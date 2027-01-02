import { Suspense } from 'react';
import { AcceptInvite } from '@/features/register/AcceptInvite';

export const metadata = { title: 'Your invitation' };

export default function Page() {
  return <Suspense><AcceptInvite /></Suspense>;
}
