'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { logoutAction } from '@/app/actions';

/**
 * The account block, top right.
 *
 * Larkin, 17 Dec 2026: "Move user details, display settings etc to top right of
 * screen." They were at the bottom of the side rail, which on a phone was below
 * the fold — and a settings link you have to scroll a 100vh rail to find is not
 * a settings link.
 *
 * A `<details>` would have been simpler and needs no JavaScript, but the menu
 * has to close when you click elsewhere and when you press Escape (Ch.10: focus
 * trapping and keyboard handling are part of the design system), and neither of
 * those is possible in CSS alone. So: a button, a popover, and the three
 * dismissals a popover owes a keyboard user.
 */
export function UserMenu({
  name,
  email,
  role,
}: {
  name: string;
  email: string;
  role: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    function onPointer(e: MouseEvent) {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  const initial = (name || email || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="usermenu" ref={box}>
      <button
        type="button"
        className="usermenu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title={`${name} · ${email} · ${role.replace(/_/g, ' ')}`}
      >
        <span className="usermenu-avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="usermenu-name">{name}</span>
        <span className="usermenu-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div className="usermenu-pop" role="menu">
          <div className="usermenu-ident">
            <div style={{ fontWeight: 700, fontSize: 13 }}>{name}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{email}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
              {role.replace(/_/g, ' ')}
            </div>
          </div>
          <Link
            href="/account/signature"
            role="menuitem"
            className="usermenu-item"
            onClick={() => setOpen(false)}
          >
            Your signature
          </Link>
          <Link
            href="/account/appearance"
            role="menuitem"
            className="usermenu-item"
            onClick={() => setOpen(false)}
          >
            Display settings
          </Link>
          <Link
            href="/account/password"
            role="menuitem"
            className="usermenu-item"
            onClick={() => setOpen(false)}
          >
            Change password
          </Link>
          <form action={logoutAction}>
            <button
              type="submit"
              role="menuitem"
              className="usermenu-item usermenu-signout"
            >
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
