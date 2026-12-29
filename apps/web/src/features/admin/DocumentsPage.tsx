'use client';

import type { SchemeKey } from '@gaf/checklist-schema';
import { DocRefList } from '@/components/DocRefList';
import { PageHead } from '@/components/PageHead';
import { schemeDocuments } from '@/lib/documents';
import { SCHEMES } from '@/lib/schemes';

/** Settings, Scheme documents: the rules and blank forms of the scheme. */
export function DocumentsPage({ scheme }: { scheme: SchemeKey }) {
  return (
    <>
      <PageHead icon="file" title="Scheme documents" sub={`Rules and forms of the ${SCHEMES[scheme].name} scheme. Blank checklists print from Checklists; each document of ${scheme === 'sea' ? 'an audit' : 'an inspection'} shows the template it is made from.`} />
      <section className="card docref-card" aria-label="Scheme documents"><DocRefList label="Scheme documents" docs={schemeDocuments(scheme)} /></section>
    </>
  );
}
