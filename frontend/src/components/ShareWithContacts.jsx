import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, MessageSquareText, Phone, Share2, Users } from 'lucide-react';
import { useToast } from './Toast.jsx';
import { Spinner } from './ui.jsx';
import { api } from '../services/api.js';
import { getTripLink, markShared, telOf, tripMessage, wasShared, whatsappOf } from '../lib/tripShare.js';

const WhatsAppIcon = (props) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" /></svg>
);

/**
 * Send this trip's live location to the rider's trusted contacts: one tap opens the phone's own messaging app with
 * the live link filled in (all contacts at once by SMS, or one by one on WhatsApp / SMS). Delta never sends
 * messages itself. The link shows the car moving and the driver's first name and car, never phone numbers.
 * `variant="prompt"`: a card on the ride screen that folds away once sent. `variant="list"`: inside the Safety sheet.
 * Prime seats pass `live`, `create` (api.prime.share) and `label`; `ride` is then { id: bookingId, driver }.
 */
export default function ShareWithContacts({ ride, variant = 'prompt', onNavigate, live, create, label }) {
  const { toast } = useToast();
  const [contacts, setContacts] = useState(null);
  const [busy, setBusy] = useState(null);
  const [sent, setSent] = useState(() => wasShared(ride.id));
  const canShare = live ?? ['accepted', 'in_progress'].includes(ride.status);

  useEffect(() => { api.contacts().then((r) => setContacts(r.contacts)).catch(() => setContacts([])); }, []);

  async function open(kind, contact) {
    setBusy(contact?.id ?? kind);
    try {
      const { url } = await getTripLink(ride.id, create);
      const text = tripMessage(ride, url, label);
      const body = encodeURIComponent(text);
      if (kind === 'whatsapp') window.open(`https://wa.me/${whatsappOf(contact.phone)}?text=${body}`, '_blank', 'noopener');
      else if (kind === 'sms') window.location.assign(`sms:${telOf(contact.phone)}?&body=${body}`);
      else if (kind === 'all') window.location.assign(`sms:${contacts.map((c) => telOf(c.phone)).join(',')}?&body=${body}`);
      else if (navigator.share) await navigator.share({ title: 'My Delta trip', text, url }).catch(() => {});
      else { await navigator.clipboard.writeText(text); toast({ tone: 'success', title: 'Message copied', body: 'Paste it to anyone you want to follow your trip.' }); }
      markShared(ride.id);
      setSent(true);
    } catch (e) {
      toast({ tone: 'warn', title: 'Couldn’t create the live link', body: e.message });
    } finally { setBusy(null); }
  }

  if (!canShare) return null;
  const list = contacts ?? [];

  // Prompt on the ride screen: folds to a one-line confirmation once shared.
  if (variant === 'prompt') {
    if (contacts === null) return null;
    if (sent) {
      return (
        <p className="flex items-center gap-2 rounded-2xl bg-success/10 px-4 py-3 text-sm font-medium text-success ring-1 ring-success/25">
          <Check className="h-4 w-4" aria-hidden /> Your trusted contacts can follow this trip live.
        </p>
      );
    }
    return (
      <div className="space-y-3 rounded-3xl bg-surface-2 p-4 ring-1 ring-line">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-accent/10 text-accent"><Users className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0">
            <p className="font-semibold">Share your live trip</p>
            <p className="text-sm text-muted">{list.length
              ? `Let ${list.map((c) => c.name.split(' ')[0]).slice(0, 3).join(', ')}${list.length > 3 ? ' and others' : ''} follow your car on the map until you arrive.`
              : 'Send a live link so someone can follow your car until you arrive.'}</p>
          </div>
        </div>
        {list.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-outline !px-3" disabled={Boolean(busy)} onClick={() => open('all')}>
              {busy === 'all' ? <Spinner /> : <MessageSquareText className="h-4 w-4" aria-hidden />} Text {list.length > 1 ? `all ${list.length}` : list[0].name.split(' ')[0]}
            </button>
            <button className="btn-outline !px-3" disabled={Boolean(busy)} onClick={() => (list.length === 1 ? open('whatsapp', list[0]) : open('share'))}>
              {list.length === 1 ? <><WhatsAppIcon className="h-4 w-4 text-[#25D366]" /> WhatsApp</> : <><Share2 className="h-4 w-4" aria-hidden /> Other apps</>}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-outline !px-3" disabled={Boolean(busy)} onClick={() => open('share')}>{busy === 'share' ? <Spinner /> : <Share2 className="h-4 w-4" aria-hidden />} Share link</button>
            <Link to="/passenger/account#safety" onClick={onNavigate} className="btn-ghost !px-3 text-sm">Add contacts</Link>
          </div>
        )}
      </div>
    );
  }

  // List inside the Safety sheet: every contact with WhatsApp and SMS.
  return (
    <div className="space-y-2">
      <p className="eyebrow">Trusted contacts</p>
      {contacts === null ? <Spinner /> : list.length === 0 ? (
        <p className="text-sm text-muted">No trusted contacts yet. <Link to="/passenger/account#safety" className="font-semibold text-accent hover:underline" onClick={onNavigate}>Add one</Link> to send your live trip in one tap.</p>
      ) : (
        <>
          <ul className="space-y-2">
            {list.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-2xl bg-surface-2 px-3 py-2.5 ring-1 ring-line">
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{c.name}</span><span className="block text-xs text-muted">{c.relationship ?? c.phone}</span></span>
                <a href={`tel:${telOf(c.phone)}`} className="btn-outline btn-icon !h-9 !w-9" aria-label={`Call ${c.name}`}><Phone className="h-4 w-4" aria-hidden /></a>
                <button className="btn-outline btn-icon !h-9 !w-9" disabled={Boolean(busy)} onClick={() => open('whatsapp', c)} aria-label={`Send live trip to ${c.name} on WhatsApp`}><WhatsAppIcon className="h-4 w-4 text-[#25D366]" /></button>
                <button className="btn-outline !px-3 !py-2 text-xs" disabled={Boolean(busy)} onClick={() => open('sms', c)} aria-label={`Text live trip to ${c.name}`}>{busy === c.id ? <Spinner /> : 'Text'}</button>
              </li>
            ))}
          </ul>
          {list.length > 1 && <button className="btn-outline w-full" disabled={Boolean(busy)} onClick={() => open('all')}><MessageSquareText className="h-4 w-4" aria-hidden /> Text all {list.length} contacts</button>}
          {sent && <p className="flex items-center gap-1.5 text-xs text-success"><Check className="h-3.5 w-3.5" aria-hidden /> Live trip sent. The link stops when the trip ends.</p>}
        </>
      )}
    </div>
  );
}
