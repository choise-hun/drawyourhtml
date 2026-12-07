const { test, expect } = require('@playwright/test');
const { checkLayout } = require('../support/layout-check');
const { installFakeCloud } = require('../support/fake-cloud');
const { setRenderWidth } = require('../support/project-ui');

for (const width of [390, 768, 1150, 1280]) {
  test('편집기 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    if (width < 1150) {
      await expect(
        page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')
      ).toBeVisible();
      await expect(page.getByRole('toolbar')).toBeHidden();
    } else {
      await expect(page.getByRole('toolbar')).toBeVisible();
      await expect(
        page.getByRole('button', { name: '내보내기' })
      ).toBeDisabled();
      const left = await page.locator('.layers').boundingBox();
      const right = await page.locator('.properties').boundingBox();
      expect(left.width).toBe(204);
      expect(right.width).toBe(256);
      expect(left.y).toBe(right.y);
    }
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('layout.png') });
    if (width >= 1150) {
      // F2-2: 좌측 `파츠` 탭(빈 상태)도 같은 폭·윗선과 정렬 규칙을 지킨다.
      await page.getByRole('tab', { name: /^파츠/ }).click();
      await expect(page.getByText('등록된 파츠가 없어요')).toBeVisible();
      const left = await page.locator('.layers').boundingBox();
      const right = await page.locator('.properties').boundingBox();
      expect(left.width).toBe(204);
      expect(left.y).toBe(right.y);
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.screenshot({ path: info.outputPath('layout-parts.png') });
    }
  });
}

// F3-1: 속성 패널 정렬 줄(다중 선택 `N개 선택` + 아이콘 4×2, 단일 선택 비활성 + 안내)
for (const width of [1150, 1280]) {
  test('정렬 줄 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await setRenderWidth(page, 390);
    await page.locator('input[type=file]').setInputFiles({
      name: 'align.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;margin:0;width:80px;height:40px}</style><button style="left:20px;top:20px">가</button><button style="left:160px;top:120px">나</button>'
      ),
    });
    const panel = page.locator('.properties');
    await expect(page.locator('.layer')).toHaveCount(2);
    await page.locator('.layer').first().click();
    await expect(panel.getByText('2개 이상 선택하면 정렬할 수 있어요')).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('align-single.png') });
    // 레이어 목록은 한 번에 하나만 고르므로 다중 선택은 캔버스에서 Shift+클릭한다.
    const stage = await page.locator('.upper-canvas').boundingBox();
    const zoom = (stage.width - 32) / 390;
    const at = (x, y) => [stage.x + 16 + x * zoom, stage.y + 16 + y * zoom];
    await page.mouse.click(...at(60, 40));
    await page.keyboard.down('Shift');
    await page.mouse.click(...at(200, 140));
    await page.keyboard.up('Shift');
    await expect(panel.getByText('2개 선택')).toBeVisible();
    const row = panel.getByRole('group', { name: '정렬' });
    const icons = row.getByRole('button');
    await expect(icons).toHaveCount(8);
    const boxes = await icons.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().toJSON())
    );
    // 4×2 격자, 칸 24px 이상(S-22), 패널 안쪽
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(2);
    expect(new Set(boxes.map((b) => Math.round(b.left))).size).toBe(4);
    for (const b of boxes) {
      expect(b.width).toBeGreaterThanOrEqual(24);
      expect(b.height).toBeGreaterThanOrEqual(24);
    }
    const right = await panel.boundingBox();
    expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(
      right.x + right.width
    );
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('align-multi.png') });
  });
}

// F3-2: 좌측 레이어 그룹 행(▾ 그룹 N + 들여쓴 자식) — 패널 안, 한 줄, 자식 들여쓰기
for (const width of [1150, 1280]) {
  test('레이어 그룹 행 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await setRenderWidth(page, 390);
    await page.locator('input[type=file]').setInputFiles({
      name: 'group.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;margin:0;width:80px;height:40px}</style><button style="left:20px;top:20px">가</button><button style="left:160px;top:120px">나</button><button style="left:260px;top:220px">아주 긴 이름을 가진 세 번째 버튼입니다</button>'
      ),
    });
    await expect(page.locator('.layer')).toHaveCount(3);
    const stage = await page.locator('.upper-canvas').boundingBox();
    const zoom = (stage.width - 32) / 390;
    const at = (x, y) => [stage.x + 16 + x * zoom, stage.y + 16 + y * zoom];
    await page.mouse.click(...at(60, 40));
    await page.keyboard.down('Shift');
    await page.mouse.click(...at(300, 240));
    await page.keyboard.up('Shift');
    await page.keyboard.press('Control+g');
    const row = page.locator('.group-row');
    await expect(row).toHaveCount(1);
    const panel = await page.locator('.layers').boundingBox();
    const r = await row.boundingBox();
    const caret = await row.locator('.caret').boundingBox();
    const name = await row.locator('.group-name').boundingBox();
    const kids = await page.locator('.layer.in').evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().toJSON())
    );
    const flat = await page.locator('.layer:not(.in)').boundingBox();
    // 한 줄: ▾와 이름이 같은 줄, 행이 패널 안
    expect(Math.abs(caret.y + caret.height / 2 - (name.y + name.height / 2))).toBeLessThan(1);
    expect(r.x).toBeGreaterThanOrEqual(panel.x);
    expect(r.x + r.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect(caret.width).toBeGreaterThanOrEqual(24);
    // 자식 2개, 패널 안, 그룹 밖 행보다 들여쓴 글자 시작
    expect(kids).toHaveLength(2);
    for (const k of kids) expect(k.right).toBeLessThanOrEqual(panel.x + panel.width);
    const pad = await page
      .locator('.layer.in')
      .first()
      .evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft));
    const flatPad = await page
      .locator('.layer:not(.in)')
      .evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft));
    expect(pad).toBeGreaterThan(flatPad);
    expect(flat.x).toBe(kids[0].left);
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('layer-group.png') });
  });
}

// F3-3: 속성 패널 재질 구역(일반 | 글래스 · 프리셋 3 · 막대 3) — 패널 안, 한 줄 세그먼트, 터치 대상 24px 이상
for (const width of [1150, 1280]) {
  test('재질 구역 배치 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await setRenderWidth(page, 390);
    await page.locator('input[type=file]').setInputFiles({
      name: 'glass.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;margin:0;left:20px;top:20px;width:160px;height:100px}</style><button>카드</button>'
      ),
    });
    const panel = page.locator('.properties');
    await expect(page.locator('.layer')).toHaveCount(1);
    await page.locator('.layer').first().click();
    const material = panel.getByRole('group', { name: '재질' });
    await material.getByRole('button', { name: '글래스' }).click();
    const presets = panel.getByRole('group', { name: '글래스 프리셋' });
    await expect(presets.getByRole('button')).toHaveText(['밝게', '맑게', '뿌옇게']);
    const sliders = panel.getByRole('slider');
    await expect(sliders).toHaveCount(3);
    await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const right = await panel.boundingBox();
    for (const group of [material, presets]) {
      const boxes = await group
        .getByRole('button')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
      // 한 줄, 칸 24px 이상(S-22), 패널 안쪽
      expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1);
      for (const b of boxes) {
        expect(b.height).toBeGreaterThanOrEqual(24);
        expect(b.right).toBeLessThanOrEqual(right.x + right.width);
      }
    }
    // 막대는 섹션 폭을 채운다(라벨·값 한 줄 + 막대)
    const groupBox = await presets.boundingBox();
    for (const s of await sliders.all()) {
      const b = await s.boundingBox();
      expect(Math.abs(b.width - groupBox.width)).toBeLessThanOrEqual(1);
    }
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('material.png') });
  });
}

// 계정 팝오버는 칩 아래에서 시안 파일 줄 위에 그려져야 한다.
for (const width of [1150, 1280]) {
  test('로그인 팝오버가 시안 파일 줄에 가려지지 않는다 ' + width, async ({ page }, info) => {
    await installFakeCloud(page);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/?deviceFiles=1');
    const designBar = page.locator('.design-bar');
    await expect(designBar).toBeVisible();
    await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
    const popover = page.getByRole('dialog', { name: '로컬 모드' });
    await expect(popover).toBeVisible();
    const heading = popover.getByText('로컬 모드', { exact: true });
    const bar = await designBar.boundingBox();
    const title = await heading.boundingBox();
    const x = title.x + title.width / 2;
    const y = title.y + title.height / 2;
    expect(y).toBeGreaterThan(bar.y);
    expect(y).toBeLessThan(bar.y + bar.height);
    expect(await popover.evaluate((element, point) =>
      element.contains(document.elementFromPoint(point.x, point.y)), { x, y })).toBe(true);
    await page.screenshot({ path: info.outputPath('cloud-popover-design-bar.png') });
    await popover.getByRole('button', { name: 'Google로 계속' }).click();
    await expect(page.getByRole('button', { name: /^계정:/ })).toBeVisible();
  });
}

// F5-3 L1: 칩·아바타·팝오버·올리기 창 4폭 검사(390·768·1150·1280), 1150에서 상단 바 한 줄
for (const width of [390, 768, 1150, 1280]) {
  test('클라우드 계정·팝오버·올리기 창 배치 ' + width, async ({ page }, info) => {
    const cloud = await installFakeCloud(page);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      return;
    }
    // 1) 비로그인 칩 + 팝오버 열림
    const chip = page.getByRole('button', { name: '이 기기에만 저장 ▾' });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(page.getByRole('dialog', { name: '로컬 모드' })).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('cloud-popover.png') });

    // 2) 문서 가져오기 후 로그인 → 올리기 창 열림
    await page.keyboard.press('Escape');
    await page.locator('input[type=file]').setInputFiles({
      name: 'l1.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;left:20px;top:20px;width:80px;height:40px}</style><button>확인</button>'
      ),
    });
    await expect(page.locator('.layer')).toHaveCount(1);
    await chip.click();
    await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
    const dialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
    await expect(dialog).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('cloud-upload-dialog.png') });

    // 3) 올리기 완료 후 R9 실패 → 오프라인 표찰("오프라인 · 이 기기에 저장됨" + [다시 시도]) + 아바타 상단 바 한 줄
    await dialog.getByRole('button', { name: '올리기' }).click();
    await expect(page.getByRole('dialog')).toContainText('1개를 클라우드에 올렸어요.');
    await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    cloud.hooks.push((req) => (req.method === 'PUT' && /\/frames\//.test(req.path) ? 'drop-before' : undefined));
    await page.locator('.layer').first().click();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(page.locator('.save-state')).toHaveText('오프라인 · 이 기기에 저장됨');
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('cloud-error-header.png') });
  });
}

// F5-4 L2: 오프라인·충돌 창·파츠 4폭 검사(390·768·1150·1280), 1150·1280 상단 정렬, 포커스 복귀 및 스크린샷
for (const width of [390, 768, 1150, 1280]) {
  test('클라우드 동기화·충돌 창·파츠 배치 ' + width, async ({ page }, info) => {
    const cloud = await installFakeCloud(page);
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    if (width < 1150) {
      await expect(page.getByText('데스크톱(폭 1150px 이상)에서 열어 주세요')).toBeVisible();
      expect((await checkLayout(page, { width })).fails).toEqual([]);
      await page.screenshot({ path: info.outputPath('f5-4-mobile.png') });
      return;
    }
    await page.locator('input[type=file]').setInputFiles({
      name: 'l2.html',
      mimeType: 'text/html',
      buffer: Buffer.from(
        '<style>body{margin:0;height:300px;background:#aec0d2}button{position:absolute;left:20px;top:20px;width:80px;height:40px}</style><button>확인</button>'
      ),
    });
    await expect(page.locator('.layer')).toHaveCount(1);
    await page.getByRole('button', { name: '이 기기에만 저장 ▾' }).click();
    await page.getByRole('dialog', { name: '로컬 모드' }).getByRole('button', { name: 'Google로 계속' }).click();
    const uploadDialog = page.getByRole('dialog', { name: '이 기기의 프로젝트 1개를 클라우드에 올릴까요?' });
    await expect(uploadDialog).toBeVisible();
    await uploadDialog.getByRole('button', { name: '올리기' }).click();
    await expect(page.getByRole('dialog')).toContainText('1개를 클라우드에 올렸어요.');
    await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
    await page.evaluate(() => window.__DYH_TEST__.retryUnit(1e7));

    // 1) 오프라인 표찰 + [다시 시도] 상단 한 줄
    let dropR9 = true;
    cloud.hooks.push((req) => (req.method === 'PUT' && /\/frames\//.test(req.path) && dropR9 ? 'drop-before' : undefined));
    await page.locator('.layer').first().click();
    await page.keyboard.press('Shift+ArrowRight');
    const badge = page.locator('.save-state');
    await expect(badge).toHaveText('오프라인 · 이 기기에 저장됨');
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('f5-4-offline-header.png') });

    // 2) 충돌 창 열기(409) + 세 버튼·제목 포커스 + Esc 포커스 복귀
    dropR9 = false;
    const pid = await page.evaluate(() => window.__DYH_TEST__.activeProject());
    cloud.bump(pid);
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect(badge).toHaveText('충돌 · 확인하기');
    await badge.click();
    const conflictDialog = page.getByRole('dialog', { name: '다른 기기에서 먼저 바뀌었어요' });
    await expect(conflictDialog).toBeVisible();
    await expect(conflictDialog.getByRole('heading')).toBeFocused();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('f5-4-conflict-dialog.png') });

    await page.keyboard.press('Escape');
    await expect(conflictDialog).toHaveCount(0);
    await expect(badge).toBeFocused();

    // 3) 좌측 파츠 탭 표시
    await page.getByRole('tab', { name: /^파츠/ }).click();
    await expect(page.getByText('등록된 파츠가 없어요')).toBeVisible();
    expect((await checkLayout(page, { width })).fails).toEqual([]);
    await page.screenshot({ path: info.outputPath('f5-4-parts.png') });
  });
}
