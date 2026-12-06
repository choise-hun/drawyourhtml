import React, { useLayoutEffect, useRef, useState } from 'react';
import { CollaborationDialog } from './SharingDialog';
import { CloudError, type CloudApi } from './cloud/api';
import type { Provider } from './cloud/auth';
import { rememberInvite, type InviteLink } from './cloud/inviteLink';
import { describe } from './cloud/sync';

export function InviteDialog({ invite, api, login, close, accepted, terminal, failed }: {
  invite: InviteLink | null; api: CloudApi | null; login: (provider: Provider) => void; close: () => void;
  accepted: (signal: AbortSignal) => Promise<boolean>; terminal: () => void; failed: boolean;
}) {
  const life = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const committed = useRef(false);
  const [providers, setProviders] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const ctl = new AbortController();
    life.current = ctl;
    busy.current = false;
    committed.current = false;
    setWorking(false);
    setError('');
    return () => ctl.abort();
  }, [api, invite?.token]);
  async function accept() {
    const signal = life.current?.signal;
    if (!api || !invite || !signal || signal.aborted || busy.current) return;
    if (!committed.current && Date.now() >= invite.expires) {
      terminal();
      return;
    }
    busy.current = true;
    setWorking(true);
    setError('');
    try {
      if (!committed.current) {
        await api.acceptInvite(invite.token, signal);
        signal.throwIfAborted();
        committed.current = true;
        rememberInvite(null);
      }
      if (!await accepted(signal) && !signal.aborted) setError('프로젝트 목록을 불러오지 못했어요.');
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof CloudError && err.status === 404 && err.code === 'INVITE_NOT_FOUND') terminal();
      else setError(describe(err));
    } finally {
      if (!signal.aborted) {
        busy.current = false;
        setWorking(false);
      }
    }
  }
  return <CollaborationDialog title={failed ? '찾을 수 없는 프로젝트예요' : '프로젝트 초대'} close={close} returnTo={null}>
    {(heading) => <>
      {heading}
      <p>{failed ? 'Home에서 다른 프로젝트를 열 수 있어요.' :
        api ? '로그인했어요. 초대를 수락할까요?' : '초대받은 이메일 계정으로 로그인하세요.'}</p>
      {error && <p role="alert">{error}</p>}
      <div className="invite-actions">
        {!failed && (api ? <button className="primary" disabled={working} onClick={() => void accept()}>
          {working ? '확인 중…' : error ? '다시 시도' : '수락'}
        </button> : providers ? <>
          <button className="primary" onClick={() => login('google')}>Google로 계속</button>
          <button onClick={() => login('github')}>GitHub로 계속</button>
        </> : <button className="primary" onClick={() => setProviders(true)}>로그인</button>)}
        <button onClick={close}>{failed ? 'Home으로' : '닫기'}</button>
      </div>
    </>}
  </CollaborationDialog>;
}
