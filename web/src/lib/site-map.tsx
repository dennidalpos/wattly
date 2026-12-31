import { lazy } from 'react';
import { BookOpen, CalendarCheck2, ClipboardList, Euro, Handshake, PlugZap, Settings, Users } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { can } from '../api/client';
import { panelsPage } from '../components/layout/Panels';
import type { HubTab } from '../components/layout/TabHub';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';
import { tr } from '../i18n';
import { TodayPage } from '../pages/TodayPage';

const ClientsPage = lazy(() => import('../pages/clients/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('../pages/clients/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('../pages/contracts/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const AffiliationPage = lazy(() => import('../pages/affiliations/AffiliationPage').then((m) => ({ default: m.AffiliationPage })));
const IssuesPage = lazy(() => import('../pages/clients/IssuesPage').then((m) => ({ default: m.IssuesPage })));
const MapPage = lazy(() => import('../pages/clients/MapPage').then((m) => ({ default: m.MapPage })));
const ExpiriesPage = lazy(() => import('../pages/contracts/ExpiriesPage').then((m) => ({ default: m.ExpiriesPage })));
const CommissionAmountsPage = lazy(() => import('../pages/commissions/CommissionAmountsPage').then((m) => ({ default: m.CommissionAmountsPage })));
const EarningsRegisterPage = lazy(() => import('../pages/commissions/EarningsRegisterPage').then((m) => ({ default: m.EarningsRegisterPage })));
const PlansPage = lazy(() => import('../pages/commissions/PlansPage').then((m) => ({ default: m.PlansPage })));
const FeasibilityPage = lazy(() => import('../pages/contracts/FeasibilityPage').then((m) => ({ default: m.FeasibilityPage })));
const PdfTemplatesPage = lazy(() => import('../pages/settings/PdfTemplatesPage').then((m) => ({ default: m.PdfTemplatesPage })));
const ImportClientsPage = lazy(() => import('../pages/clients/ImportClientsPage').then((m) => ({ default: m.ImportClientsPage })));
const ImportStatusPage = lazy(() => import('../pages/contracts/ImportStatusPage').then((m) => ({ default: m.ImportStatusPage })));
const RolesPage = lazy(() => import('../pages/settings/UsersAdminPage').then((m) => ({ default: m.RolesPage })));
const TransfersPage = lazy(() => import('../pages/settings/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const MandatesHub = lazy(() => import('../pages/mandates/MandatesHub').then((m) => ({ default: m.MandatesHub })));
const SuppliersPage = lazy(() => import('../pages/mandates/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const AgenciesPage = lazy(() => import('../pages/mandates/AgenciesPage').then((m) => ({ default: m.AgenciesPage })));
const MandatesPage = lazy(() => import('../pages/mandates/MandatesPage').then((m) => ({ default: m.MandatesPage })));
const AccessPage = lazy(() => import('../pages/mandates/AccessPage').then((m) => ({ default: m.AccessPage })));
const PortalContractsPage = lazy(() => import('../pages/contracts/PortalContractsPage').then((m) => ({ default: m.PortalContractsPage })));
const FormsPage = lazy(() => import('../pages/forms/FormsPage').then((m) => ({ default: m.FormsPage })));
const ModulisticaPage = lazy(() => import('../pages/modulistica/ModulisticaPage').then((m) => ({ default: m.ModulisticaPage })));
const UsersAdminPage = lazy(() => import('../pages/settings/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage })));
const NewClientFromDocPage = lazy(() => import('../pages/clients/NewClientFromDocPage').then((m) => ({ default: m.NewClientFromDocPage })));
const OrgSettingsPage = lazy(() => import('../pages/settings/OrgSettingsPage').then((m) => ({ default: m.OrgSettingsPage })));
const RemindersPage = lazy(() => import('../pages/settings/RemindersPage').then((m) => ({ default: m.RemindersPage })));
const ModulesPage = lazy(() => import('../pages/settings/ModulesPage').then((m) => ({ default: m.ModulesPage })));
const BackupSettingsPage = lazy(() => import('../pages/settings/BackupSettingsPage').then((m) => ({ default: m.BackupSettingsPage })));
const AuditLogPage = lazy(() => import('../pages/settings/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
const AccountPage = lazy(() => import('../pages/settings/AccountPage').then((m) => ({ default: m.AccountPage })));
const FirstStepsPage = lazy(() => import('../pages/FirstStepsPage').then((m) => ({ default: m.FirstStepsPage })));
const PreferencesPage = lazy(() => import('../pages/settings/PreferencesPage').then((m) => ({ default: m.PreferencesPage })));
const CreditsPage = lazy(() => import('../pages/settings/CreditsPage').then((m) => ({ default: m.CreditsPage })));
const SourcesPage = lazy(() => import('../pages/settings/SourcesPage').then((m) => ({ default: m.SourcesPage })));

/** Una scheda nuova per ogni cliente: passando dall'uno all'altro (ricerca) moduli e dati del primo non restano aperti. */
function ClientRoute() {
  const { id } = useParams();
  return <ClientDetailPage key={id} />;
}

/** Come per i clienti: passando da un'agenzia all'altra non restano in vista i dati della prima. */
function AgencyRoute() {
  const { key = '' } = useParams();
  return <AffiliationPage key={key} origin={key} />;
}

/** Voce del menu con le sue pagine, che si scelgono dalle linguette in alto. */
export interface SiteSection {
  /** Inizio degli indirizzi della voce: dice quale voce è aperta */
  base: string;
  label: string;
  icon: typeof Users;
  pages: HubTab[];
  /** Cornice propria al posto delle sole linguette */
  Hub?: typeof MandatesHub;
}

/** Pagine senza una linguetta: ci si arriva da un pulsante o da un elenco. */
export const SINGLE_PAGES = [
  { to: '/primi-passi', element: <FirstStepsPage /> },
  { to: '/clienti/nuovo-da-documento', element: <NewClientFromDocPage /> },
  { to: '/clienti/importa', element: <ImportClientsPage /> },
  { to: '/pratiche/aggiorna-da-file', element: <ImportStatusPage /> },
  { to: '/clienti/:id/:tab?', element: <ClientRoute /> },
  { to: '/fornitori/agenzie/:key/:tab?', element: <AgencyRoute /> }
];

/** Indirizzi di prima e pagina che li ha sostituiti: restano nei preferiti, nelle email già partite e nella pagina iniziale scelta. */
export const MOVED = [
  { from: '/pratiche/portale', into: '/portali/pratiche' },
  { from: '/fornitori/accessi', into: '/portali/accessi' },
  { from: '/offerte/verifica', into: '/pratiche/verifica' },
  { from: '/offerte/moduli', into: '/pratiche/moduli' },
  { from: '/provvigioni/riepilogo', into: '/provvigioni' }
];
export const movedTo = (address: string): string => MOVED.find((m) => m.from === address)?.into ?? address;

/**
 * L'unico elenco delle pagine: da qui nascono menu, linguette, titoli, ricerca, rotte e scelta della pagina iniziale.
 * `hidden` dice chi non le vede. Gli indirizzi si scrivono per intero: `server/test/site-map.test.ts` li legge da qui e controlla
 * che ogni collegamento del programma e delle email porti a uno di questi.
 */
export function useSiteMap(): SiteSection[] {
  const { user, org } = useAuth();
  const { hasPortals, loaded } = usePortal();
  // Senza un portale in funzione le sue pagine non ci sono: né nel menu, né nella ricerca, né dal loro indirizzo
  const portalPage = { hidden: !hasPortals, pending: !loaded };
  const settings = { hidden: !can(user, 'settings.manage') };
  const users = { hidden: !can(user, 'users.manage') };
  return [
    { base: '/', label: tr('Oggi'), icon: CalendarCheck2, pages: [{ to: '/', label: tr('Oggi'), element: <TodayPage /> }] },
    {
      base: '/clienti', label: tr('Clienti'), icon: Users,
      pages: [
        { to: '/clienti', label: tr('Elenco'), element: <ClientsPage /> },
        { to: '/clienti/mappa', label: tr('Mappa'), element: <MapPage />, hidden: !org.mapsEnabled },
        { to: '/clienti/da-sistemare', label: tr('Da completare'), element: <IssuesPage /> }
      ]
    },
    {
      base: '/pratiche', label: tr('Pratiche'), icon: ClipboardList,
      pages: [
        { to: '/pratiche', label: tr('Elenco'), element: <ContractsPage />, linkFilters: true },
        { to: '/pratiche/scadenze', label: tr('Scadenze'), element: <ExpiriesPage />, linkFilters: true },
        { to: '/pratiche/verifica', label: tr('Verifica regole'), element: <FeasibilityPage /> },
        {
          to: '/pratiche/moduli', label: tr('Moduli da compilare'), element: <FormsPage />,
          contains: [{ link: '/pratiche/moduli', label: tr('PDA precompilate') }, { link: '/pratiche/moduli?modulo=scheda', label: tr('Scheda raccolta dati') }]
        }
      ]
    },
    {
      base: '/provvigioni', label: tr('Provvigioni'), icon: Euro,
      pages: [
        { to: '/provvigioni', label: tr('Riepilogo'), element: <CommissionAmountsPage /> },
        {
          to: '/provvigioni/piani', label: tr('Piani'), element: <PlansPage />,
          contains: [{ link: '/provvigioni/piani', label: tr('Piani scritti a mano') }, ...(hasPortals ? [{ link: '/provvigioni/piani#portale', label: tr('Piani dal portale') }] : [])]
        },
        { to: '/provvigioni/compensi', label: tr('Registro compensi'), element: <EarningsRegisterPage /> }
      ]
    },
    {
      base: '/offerte', label: tr('Documenti e CTE'), icon: BookOpen,
      pages: [{ to: '/offerte', label: tr('Documenti e CTE'), element: <ModulisticaPage />, contains: [{ link: '/offerte?vista=storico', label: tr('Storico di CTE e documenti') }] }]
    },
    {
      base: '/fornitori', label: tr('Fornitori e agenzie'), icon: Handshake, Hub: MandatesHub,
      pages: [
        { to: '/fornitori', label: tr('Fornitori'), element: <SuppliersPage /> },
        { to: '/fornitori/agenzie', label: tr('Agenzie'), element: <AgenciesPage /> },
        { to: '/fornitori/mandati', label: tr('Mandati'), element: <MandatesPage /> }
      ]
    },
    {
      base: '/portali', label: tr('Portali'), icon: PlugZap,
      pages: [
        { to: '/portali/pratiche', label: tr('Pratiche dal portale'), element: <PortalContractsPage />, linkFilters: true, ...portalPage },
        { to: '/portali/accessi', label: tr('Accessi ai portali'), element: <AccessPage />, ...portalPage }
      ]
    },
    {
      base: '/impostazioni', label: tr('Impostazioni'), icon: Settings,
      pages: [
        {
          to: '/impostazioni/profilo', label: tr('Profilo'),
          ...panelsPage([
            { link: '/impostazioni/profilo#account', label: tr('Il mio account'), element: <AccountPage /> },
            { link: '/impostazioni/profilo#preferenze', label: tr('Preferenze'), element: <PreferencesPage /> }
          ])
        },
        {
          to: '/impostazioni/azienda', label: tr('Azienda'),
          ...panelsPage([
            { link: '/impostazioni/azienda#organizzazione', label: tr('Organizzazione'), element: <OrgSettingsPage />, ...settings },
            { link: '/impostazioni/azienda#modelli', label: tr('Intestazione e modelli PDF'), element: <PdfTemplatesPage />, ...settings },
            { link: '/impostazioni/azienda#avvisi', label: tr('Avvisi email'), element: <RemindersPage />, ...settings }
          ])
        },
        {
          to: '/impostazioni/utenti', label: tr('Utenti'),
          ...panelsPage([
            { link: '/impostazioni/utenti#elenco', label: tr('Elenco degli utenti'), element: <UsersAdminPage />, ...users },
            { link: '/impostazioni/utenti#ruoli', label: tr('Ruoli e permessi'), element: <RolesPage />, ...users },
            { link: '/impostazioni/utenti#passaggio', label: tr('Passaggio clienti'), element: <TransfersPage />, hidden: !can(user, 'clients.assign') }
          ])
        },
        {
          to: '/impostazioni/dati', label: tr('Dati'),
          ...panelsPage([
            { link: '/impostazioni/dati#copie', label: tr('Copie di sicurezza e ripristino'), element: <BackupSettingsPage />, hidden: !can(user, 'backup.manage') },
            { link: '/impostazioni/dati#registro', label: tr('Registro attività'), element: <AuditLogPage />, hidden: !can(user, 'audit.view') }
          ])
        },
        { to: '/impostazioni/moduli', label: tr('Moduli'), element: <ModulesPage />, ...settings },
        {
          to: '/impostazioni/informazioni', label: tr('Informazioni'),
          ...panelsPage([
            { link: '/impostazioni/informazioni#crediti', label: tr('Informazioni e crediti'), element: <CreditsPage /> },
            { link: '/impostazioni/informazioni#riferimenti', label: tr('Riferimenti'), element: <SourcesPage /> }
          ])
        }
      ]
    }
  ];
}
