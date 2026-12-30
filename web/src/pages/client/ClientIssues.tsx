import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { MapButton } from '../../components/address/AddressMap';
import { IssueKindTag } from '../../components/records/IssueKindTag';
import { Button, useGuardedLink, useToast } from '../../components/ui';
import { issueKind } from '@shared/issues';
import { acceptIssue, byKind, issueDetail, issueLabel, issueTo, type IssueGroup } from '../../lib/issues';
import { OtherClient } from '../IssuesPage';
import { tr } from '../../i18n';

/** Avviso nella scheda: cosa correggere o completare per questo cliente. I dati facoltativi restano nella pagina Da completare. */
export function ClientIssues({ clientId, data }: { clientId: number; data: unknown }) {
  const [issues, setIssues] = useState<IssueGroup[]>([]);
  const toast = useToast();
  const guardLink = useGuardedLink();
  const [version, setVersion] = useState(0);
  // `data` cambia a ogni ricarica della scheda, cioè dopo ogni salvataggio
  useEffect(() => {
    let on = true;
    api<{ issues: IssueGroup[] }>(`/api/issues?clientId=${clientId}`).then((r) => { if (on) setIssues(r.issues.filter((g) => !g.accepted && g.level !== 'facoltativi').sort(byKind)); }).catch(() => { /* l'avviso è in più: la scheda resta usabile */ });
    return () => { on = false; };
  }, [clientId, data, version]);
  if (issues.length === 0) return null;
  const wrong = issues.filter((g) => g.level === 'correggere').length;
  const parts = [wrong ? tr('{{n}} da correggere', { n: wrong }) : '', issues.length > wrong ? tr('{{n}} da completare', { n: issues.length - wrong }) : ''].filter(Boolean);
  const accept = async (g: IssueGroup) => {
    try { await acceptIssue(g, true, true); setVersion((v) => v + 1); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <details className={`rounded-md border text-xs ${wrong ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
      <summary className="cursor-pointer px-3 py-2 font-medium">{tr('Da completare')}: {wrong ? parts.join(', ') : issues.length}</summary>
      <ul className="border-t border-line bg-white text-slate-700 divide-y divide-line rounded-b-md">
        {issues.map((g, i) => (
          <li key={g.code} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1.5">
            <div className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 sm:flex-row">
              <IssueKindTag kind={issueKind(g.code)} repeated={i > 0 && issueKind(issues[i - 1].code) === issueKind(g.code)} className="sm:w-40" />
              <div className="min-w-0 break-words">
                <Link to={issueTo(g)} onClick={(e) => guardLink(e, issueTo(g))} className="font-semibold text-brand-strong tap-link hover:underline">{issueLabel(g.code)}</Link>
                {issueDetail(g) && <span className="text-muted"> · {issueDetail(g)}</span>}{g.addresses?.map((a) => <MapButton key={a} address={a} />)}
                <OtherClient g={g} />
              </div>
            </div>
            <Button variant="link" className="max-md:p-2" onClick={() => void accept(g)}>{tr('Ignora avviso')}</Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
