import Darwin
import Foundation
import Security

struct SetupError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

struct RedeemResponse: Decodable {
    let connectionId: String
    let mcpUrl: String
    let token: String
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

struct Connection {
    let id: String
    let url: URL
    let alias: String
    var variable: String { "DYH_MCP_TOKEN_" + alias.dropFirst(4).uppercased() }

    init(id: String, address: String, length: Int) throws {
        guard let uuid = UUID(uuidString: id),
              let parts = URLComponents(string: address), parts.scheme == "https",
              parts.host != nil, parts.path == "/mcp", parts.query == nil, parts.fragment == nil,
              parts.user == nil, parts.password == nil, let url = parts.url else {
            throw SetupError("앱에 표시된 전체 연결 ID와 HTTPS MCP 주소를 확인하세요.")
        }
        self.id = uuid.uuidString.lowercased()
        self.url = url
        alias = "dyh-" + self.id.replacingOccurrences(of: "-", with: "").prefix(length)
    }

    var key: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "drawyourhtml.codex.project." + url.absoluteString,
         kSecAttrAccount as String: id]
    }

    func savedToken() throws -> String? {
        var query = key
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data,
              let token = String(data: data, encoding: .utf8), !token.isEmpty else {
            throw SetupError("키체인 항목을 읽지 못했습니다. 키체인 접근을 확인하세요.")
        }
        return token
    }

    func redeem() async throws {
        if try savedToken() != nil {
            print("이미 보관된 토큰이 있습니다. registration 단계부터 이어가세요.")
            return
        }
        guard isatty(STDIN_FILENO) == 1, let input = getpass("연결 티켓 (숨김 입력): ") else {
            throw SetupError("개인 로컬 터미널에서 숨김 입력을 사용하세요.")
        }
        let ticket = String(cString: input)
        memset(input, 0, strlen(input))
        guard ticket.range(of: #"^dyh_ptkt_[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else {
            throw SetupError("프로젝트용 티켓 형식을 확인하세요.")
        }
        let endpoint = url.deletingLastPathComponent().appendingPathComponent("api/v1/mcp/setup-tickets/redeem")
        var request = URLRequest(url: endpoint, timeoutInterval: 5)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["ticket": ticket, "clientName": "Codex Desktop"])
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw SetupError("교환 결과 미확인. 앱에서 이 연결 ID의 상태를 조회하세요.")
        }
        guard let http = response as? HTTPURLResponse, http.statusCode == 201 else {
            switch (response as? HTTPURLResponse)?.statusCode {
            case 401: throw SetupError("401 INVALID_TICKET. 앱에서 만료·소비 여부를 확인하세요.")
            case 409: throw SetupError("409 TOKEN_LIMIT. 앱에서 사용하지 않는 토큰을 확인하세요.")
            default: throw SetupError("교환 실패. 앱에서 해당 연결의 상태를 확인하세요.")
            }
        }
        var item = key
        item[kSecValueData as String] = try validatedToken(data)
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw SetupError("교환은 완료됐지만 토큰을 저장하지 못했습니다. 앱에서 연결 상태와 기존 키체인 항목을 확인하세요.")
        }
        print("토큰 보관 완료. registration 단계로 이어가세요.")
    }

    func validatedToken(_ data: Data) throws -> Data {
        guard let redeemed = try? JSONDecoder().decode(RedeemResponse.self, from: data),
              UUID(uuidString: redeemed.connectionId)?.uuidString.lowercased() == id,
              redeemed.mcpUrl == url.absoluteString,
              redeemed.token.range(of: #"^dyh_ppat_[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else {
            throw SetupError("교환 응답의 대상 또는 형식 불일치. 앱에서 소비된 연결을 확인하세요.")
        }
        return Data(redeemed.token.utf8)
    }

    func registration() throws {
        guard try savedToken() != nil else {
            throw SetupError("보관된 토큰이 없습니다. 앱에서 이 연결 ID의 티켓 상태를 확인하세요.")
        }
        // JSON basic strings are TOML-compatible for this HTTPS URL.
        let quotedURL = String(decoding: try JSONEncoder().encode(url.absoluteString), as: UTF8.self)
            .replacingOccurrences(of: "\\/", with: "/")
        print("# drawyourhtml connectionId: \(id)")
        print("[mcp_servers.\(alias)]")
        print("url = \(quotedURL)")
        print("bearer_token_env_var = \"\(variable)\"")
    }

    func launch(_ executable: String) throws {
        guard executable.hasPrefix("/"), FileManager.default.isExecutableFile(atPath: executable) else {
            throw SetupError("실행 가능한 Codex 데스크톱 앱 바이너리의 절대 경로를 지정하세요.")
        }
        guard let token = try savedToken() else {
            throw SetupError("보관된 토큰이 없습니다. 앱에서 이 연결 ID의 상태를 확인하세요.")
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        var environment = ProcessInfo.processInfo.environment
        environment[variable] = token
        process.environment = environment
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
    }
}

do {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard arguments.count >= 4, let length = Int(arguments[3]), [8, 12].contains(length) else {
        throw SetupError("사용법: swift scripts/codex-project-mcp.swift redeem|registration|launch <연결 UUID> <MCP 주소> <8|12> [앱 실행 파일]")
    }
    let connection = try Connection(id: arguments[1], address: arguments[2], length: length)
    switch (arguments[0], arguments.count) {
    case ("redeem", 4): try await connection.redeem()
    case ("registration", 4): try connection.registration()
    case ("launch", 5): try connection.launch(arguments[4])
    default: throw SetupError("명령과 인자 개수를 확인하세요.")
    }
} catch {
    let message = (error as? SetupError)?.message ?? "로컬 설정 또는 실행에 실패했습니다."
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
