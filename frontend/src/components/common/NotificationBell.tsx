import React, { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import {
  useGetNotificationsQuery,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation
} from '../../api/financeApi';
import { formatDate } from '../../lib/formatters';

/** In-app notification centre fed by the notifications-service (event-driven). Polls every 8s. */
export const NotificationBell: React.FC = () => {
  const [open, setOpen] = useState(false);
  const { data } = useGetNotificationsQuery(undefined, { pollingInterval: 8000 });
  const [markRead] = useMarkNotificationReadMutation();
  const [markAll] = useMarkAllNotificationsReadMutation();

  const items = data?.data.items ?? [];
  const unread = data?.data.unread ?? 0;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative p-2 rounded-xl text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition active:scale-95 focus-visible:ring-2 focus-visible:ring-brand-500"
        title="Notifications"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
      >
        <Bell className="w-5 h-5" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 bg-brand-600 text-white font-bold text-[10px] min-w-5 h-5 px-1 rounded-full flex items-center justify-center shadow-sm">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 w-80 bg-white rounded-2xl shadow-xl border border-stone-100 z-50 overflow-hidden"
          onMouseLeave={() => setOpen(false)}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-stone-100">
            <p className="text-xs font-bold text-stone-900">Notifications</p>
            {unread > 0 && (
              <button
                onClick={() => markAll()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:text-brand-900"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-stone-100">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-stone-400">You are all caught up.</p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  onClick={() => !n.read && markRead(n.id)}
                  className={`w-full text-left px-4 py-3 transition hover:bg-stone-50 ${n.read ? '' : 'bg-brand-50/50'}`}
                >
                  <div className="flex items-start gap-2">
                    {!n.read && <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-brand-600 flex-shrink-0" />}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-stone-900">{n.title}</p>
                      <p className="text-[11px] text-stone-600 leading-snug mt-0.5">{n.message}</p>
                      <p className="text-[10px] text-stone-400 mt-1">{formatDate(n.createdAt)}</p>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
