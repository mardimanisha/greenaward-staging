'use client';

import { authMode } from '@gaf/auth';

/** On every page while the portal is not connected: nothing entered here is sent, and the records are invented. */
export function TestSiteNote() {
  if (authMode !== 'mock') return null;
  return <p className="test-note" role="note"><b>Test site with invented data.</b> Nothing you enter is sent to Green Award. To sign in, use any email address and a made-up password of 12 characters or more.</p>;
}
