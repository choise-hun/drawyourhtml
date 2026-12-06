const KEY = 'dyh:invitation';
const LIFETIME = 15 * 60 * 1000;

export type InviteLink = { token: string; expires: number; userId?: string };

export function rememberInvite(invite: InviteLink | null) {
  try {
    if (invite) sessionStorage.setItem(KEY, JSON.stringify(invite));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private browsing may disable storage. The current screen can still handle the link.
  }
}

export function readInvite(): InviteLink | null {
  const url = new URL(location.href);
  if (url.hash.startsWith('#invite=')) {
    const token = url.hash.slice('#invite='.length);
    history.replaceState(history.state, '', url.pathname + url.search);
    const invite = { token: token.length <= 256 ? token : '', expires: Date.now() + LIFETIME };
    rememberInvite(invite);
    return invite;
  }
  try {
    const raw = sessionStorage.getItem(KEY);
    const invite = raw && JSON.parse(raw) as InviteLink;
    if (invite && typeof invite.token === 'string' && invite.expires > Date.now()) return invite;
  } catch {
    // Fold unavailable or malformed storage into the normal empty state.
  }
  rememberInvite(null);
  return null;
}
