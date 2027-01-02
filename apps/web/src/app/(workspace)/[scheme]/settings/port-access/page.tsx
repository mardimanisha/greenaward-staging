import { PartnersPage } from '@/features/admin/PartnersPage';
import { schemeOf, type SchemeParams } from '../../scheme-param';

export const metadata = { title: 'Port access' };

export default async function Page({ params }: { params: SchemeParams }) {
  const scheme = await schemeOf(params);
  return <PartnersPage key={scheme} scheme={scheme} />;
}
