import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CloudError, type CloudApi, type InviteRole, type Sharing, type SharingMember } from './cloud/api';
import { describe } from './cloud/sync';

const ROLE = { owner: '소유자', editor: '편집자', viewer: '보기 전용' };
const MAIL = { queued: '보내는 중…', sent: '보냄', failed: '전송 실패' };
const ALIGN = 'shareCol:left';

export function CollaborationDialog({ title, close, returnTo, children }: {
  title: string; close: () => void; returnTo: HTMLElement | null; children: (heading: React.ReactNode) => React.ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = React.useId();
  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    heading.current?.focus();
    return () => {
      dialog.close();
      const back = returnTo?.isConnected ? returnTo :
        document.querySelector<HTMLElement>('.side-head [aria-label^="프로젝트 메뉴"], .tabbar [aria-label="홈"]');
      back?.focus();
    };
  }, [returnTo]);
  return (
    <dialog ref={box} className="sharing-dialog" aria-labelledby={titleId} data-canvas-keys="off"
      onCancel={(event) => { event.preventDefault(); close(); }}>
      {children(<h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>)}
    </dialog>
  );
}

export function SharingDialog({ api, pid, userId, name, pulse, presence, connecting, returnTo, close, onMembers, onMissing }: {
  api: CloudApi;
  pid: string;
  userId: string;
  name: string;
  pulse: number;
  presence: string[] | null;
  connecting: boolean;
  returnTo: HTMLElement | null;
  close: () => void;
  onMembers: (members: SharingMember[]) => void;
  onMissing: () => void;
}) {
  const life = useRef<AbortController | null>(null);
  const reload = useRef<(() => Promise<void>) | null>(null);
  const busy = useRef(false);
  const invite = useRef<{ invitationId: string; email: string; role: InviteRole } | null>(null);
  const [data, setData] = useState<Sharing | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InviteRole>('viewer');
  const [working, setWorking] = useState(false);
  const [confirm, setConfirm] = useState<SharingMember | null>(null);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const owner = data?.members.some((person) => person.userId === userId && person.role === 'owner');

  useLayoutEffect(() => {
    const ctl = new AbortController();
    life.current = ctl;
    let running: Promise<void> | null = null;
    let again = false;
    reload.current = () => {
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        do {
          again = false;
          try {
            const next = await api.getSharing(pid, ctl.signal);
            ctl.signal.throwIfAborted();
            setData(next);
            onMembers(next.members);
            setLoadError('');
          } catch (error) {
            if (ctl.signal.aborted) return;
            setData(null);
            onMembers([]);
            if (error instanceof CloudError && error.status === 404 && error.code === 'NOT_FOUND') onMissing();
            else setLoadError(describe(error));
          }
        } while (again && !ctl.signal.aborted);
      })().finally(() => { running = null; });
      return running;
    };
    return () => {
      ctl.abort();
      reload.current = null;
    };
  }, [api, pid, onMembers, onMissing]);

  useEffect(() => { void reload.current?.(); }, [pulse]);
  const queued = !!data?.invites.some((row) => row.status === 'queued');
  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => void reload.current?.(), 5000);
    return () => clearInterval(timer);
  }, [queued]);
  useEffect(() => { if (confirm) keepButton.current?.focus(); }, [confirm]);

  async function mutate(action: (signal: AbortSignal) => Promise<void>, text: string, after?: () => void) {
    const signal = life.current?.signal;
    if (!owner || busy.current || !signal || signal.aborted) return;
    busy.current = true;
    setWorking(true);
    setFeedback(null);
    try {
      await action(signal);
      signal.throwIfAborted();
      setFeedback({ error: false, text });
      after?.();
    } catch (error) {
      if (!signal.aborted) setFeedback({ error: true, text: describe(error) });
    } finally {
      if (!signal.aborted) {
        await reload.current?.();
        if (!signal.aborted) {
          busy.current = false;
          setWorking(false);
        }
      }
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const address = email.trim().toLowerCase();
    const request = invite.current?.email === address && invite.current.role === role ?
      invite.current : { invitationId: crypto.randomUUID(), email: address, role };
    invite.current = request;
    void mutate((signal) => api.invite(pid, request, signal), '초대를 등록했어요.', () => {
      invite.current = null;
      setEmail('');
    });
  }

  return (
    <CollaborationDialog title="프로젝트 공유" close={close} returnTo={returnTo}>
      {(heading: React.ReactNode) => <>
        <header className="share-head" data-align-group={ALIGN}>
          <div data-align-group="shareHead:center-y@1150">{heading}<p>{name}</p></div>
          <span className="share-presence" role="status" data-align-group="shareHead:center-y@1150">
            {presence ? presence.length + '명 접속 중' : connecting ? '접속 상태 확인 중…' : '접속 상태를 확인할 수 없어요'}
          </span>
          <button ref={closeButton} aria-label="공유 창 닫기" data-align-group="shareHead:center-y@1150" onClick={close}>×</button>
        </header>
        {loadError && <p role="alert">{loadError} <button onClick={() => void reload.current?.()}>다시 시도</button></p>}
        {!data && !loadError && <p role="status">공유 목록 확인 중…</p>}
        {owner && <form className="share-invite" data-align-group={ALIGN} onSubmit={submit}>
          <label htmlFor="share-email">이메일로 초대</label>
          <input id="share-email" aria-label="초대할 이메일" ref={emailInput} type="email" required maxLength={254} disabled={working}
            placeholder="name@example.com" data-align-group="inviteRow:center-y@1150" value={email}
            onChange={(event) => { invite.current = null; setEmail(event.target.value); }} />
          <select aria-label="초대할 역할" disabled={working} data-align-group="inviteRow:center-y@1150" value={role}
            onChange={(event) => { invite.current = null; setRole(event.target.value as InviteRole); }}>
            <option value="viewer">보기 전용</option><option value="editor">편집자</option>
          </select>
          <button className="primary" data-align-group="inviteRow:center-y@1150" disabled={working}>초대</button>
        </form>}
        {feedback && <p className="share-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        {data && <section data-align-group={ALIGN}>
          <h3>접근 권한이 있는 사람</h3>
          {data.members.map((person) => {
            const align = 'memberRow' + person.userId.replaceAll('-', '') + ':center-y@1150';
            return <React.Fragment key={person.userId}>
              <div className="share-person">
                <span data-align-group={align}>
                  <b>{person.displayName}</b>
                  {presence && <small>{presence.includes(person.userId) ? '접속 중' : '오프라인'}</small>}
                </span>
                {owner && person.role !== 'owner' ? <>
                  <select aria-label={person.displayName + '의 역할'} value={person.role} disabled={working}
                    data-align-group={align}
                    onChange={(event) => {
                      const next = event.target.value as InviteRole;
                      void mutate((signal) => api.changeMember(pid, person, next, signal), person.displayName + '의 역할을 바꿨어요.');
                    }}>
                    <option value="viewer">보기 전용</option><option value="editor">편집자</option>
                  </select>
                  <button disabled={working} data-align-group={align}
                    onClick={(event) => { removeButton.current = event.currentTarget; setConfirm(person); }}>제거</button>
                </> : <span data-align-group={align}>{ROLE[person.role]}</span>}
              </div>
              {confirm?.userId === person.userId && owner &&
                <div className="share-feedback">
                  <p>{confirm.displayName}의 접근 권한을 제거할까요?</p>
                  <button ref={keepButton} onClick={() => { setConfirm(null); removeButton.current?.focus(); }}>취소</button>{' '}
                  <button disabled={working} onClick={() => void mutate(
                    (signal) => api.removeMember(pid, confirm, signal), confirm.displayName + '의 접근 권한을 제거했어요.',
                    () => { setConfirm(null); closeButton.current?.focus(); },
                  )}>제거</button>
                </div>}
            </React.Fragment>;
          })}
          {data.members.length === 1 && data.invites.length === 0 && <p>아직 초대한 사람이 없어요</p>}
        </section>}
        {owner && <section data-align-group={ALIGN}>
          <h3>대기 중인 초대</h3>
          {!data?.invites.length && <p>대기 중인 초대가 없어요.</p>}
          {data?.invites.map((row) => <div key={row.invitationId} className="share-person">
            <span>{row.email}<small>{ROLE[row.role]} · {MAIL[row.status]}</small></span>
            <button aria-label={row.email + ' 초대 취소'} disabled={working} onClick={() => void mutate(
              (signal) => api.cancelInvite(pid, row.invitationId, signal), '초대를 취소했어요.', () => emailInput.current?.focus(),
            )}>취소</button>
          </div>)}
        </section>}
      </>}
    </CollaborationDialog>
  );
}
