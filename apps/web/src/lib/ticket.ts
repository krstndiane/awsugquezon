import { pages } from '@cloud-quezon/content/pages';
import { fill, labels } from '@cloud-quezon/content';
import type { ConfirmResponse, SeatResponse, TokenRequest } from '@cloud-quezon/contract';
import { el, Failure, message, post } from './api';

const { seat, confirm } = pages;
const ticket = el('ticket');
const isSeat = ticket.dataset.seat === 'true';
const p = isSeat ? seat : confirm;
const action = el<HTMLButtonElement>('action');
const dialog = el<HTMLDialogElement>('cancel');

function render(state: { heading: string; text: string }, label?: string, run?: () => void) {
  el('heading').textContent = state.heading;
  el('info').textContent = fill(state.text, { contactEmail: ticket.dataset.contact || labels.tba });
  action.hidden = !label;
  action.textContent = label ?? '';
  action.onclick = run ?? null;
  if (document.activeElement === action || document.activeElement === document.body)
    el('heading').focus();
}

async function start() {
  const key = isSeat ? 'seat-token' : 'confirm-token';
  // Discard the previous ticket even when the replacement link is malformed.
  const newLink = location.hash.startsWith('#token=');
  let hash = newLink ? location.hash : '';
  try {
    if (newLink) sessionStorage.removeItem(key);
    else hash = sessionStorage.getItem(key) ?? '';
  } catch {
    /* Storage may be blocked. The open page still works. */
  }
  const forget = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* Storage disabled. */
    }
  };
  const contract = await import('./contract').catch(() => null);
  if (!contract) return render(p.error, labels.actions.retry, () => location.reload());
  const { readTokenFromHash, routes } = contract;
  const token = readTokenFromHash(hash);
  if (newLink && token) {
    try {
      sessionStorage.setItem(key, '#token=' + token);
    } catch {
      /* Keep only in memory. */
    }
  }
  if (newLink && location.hash === hash) history.replaceState(null, '', location.pathname);
  if (!token) return render(p.invalid);
  const body: TokenRequest = { token };
  async function send(cancel = false) {
    action.hidden = true;
    action.onclick = null;
    el('info').textContent = cancel ? seat.cancel.loading : p.loading;
    try {
      if (!isSeat) {
        const result = await post<ConfirmResponse>(routes.confirmMember.path, body);
        return render(
          result.alreadyConfirmed
            ? confirm.alreadyConfirmed
            : result.seat?.status === 'WAITING'
              ? confirm.waiting
              : result.seat?.status === 'RESERVED'
                ? confirm.seatReserved
                : confirm.confirmed,
        );
      }
      const { seat: result } = await post<SeatResponse>(
        cancel ? routes.cancelSeat.path : routes.viewSeat.path,
        body,
      );
      if (result.status === 'CANCELLED') return render(seat.cancelled);
      const waiting = result.status === 'WAITING';
      render(
        waiting ? seat.waiting : seat.reserved,
        waiting ? seat.cancel.waitingButton : seat.cancel.button,
        () => {
          dialog.returnValue = '';
          dialog.showModal();
        },
      );
    } catch (error) {
      if (error instanceof Failure) {
        if (error.detail.code === 'TOKEN_INVALID' || error.detail.code === 'TOKEN_EXPIRED')
          forget();
        if (error.detail.code === 'TOKEN_INVALID') return render(p.invalid);
        if (error.detail.code === 'TOKEN_EXPIRED') {
          el('again').hidden = isSeat;
          return render(p.expired);
        }
      }
      render(
        {
          heading: cancel ? seat.cancel.error : p.error.heading,
          text: message(error, p.error.text),
        },
        labels.actions.retry,
        () => void send(),
      );
    }
  }
  if (isSeat) {
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'yes') void send(true);
    });
    await send();
  } else render(confirm.ready, confirm.ready.button, () => void send());
}
void start();

// A second email link can navigate this tab without replacing the document.
// Start with fresh handlers and discard the previous ticket, including any open dialog.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#token=')) location.reload();
});
