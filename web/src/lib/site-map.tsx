import { lazy } from 'react';
import { BookOpen, CalendarCheck2, ClipboardList, Euro, Handshake, Settings, Users } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { can } from '../api/client';
import type { HubTab } from '../components/layout/TabHub';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';
import { tr } from '../i18n';
import { TodayPage } from '../pages/TodayPage';

const DashboardPage = lazy(() => import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('../pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ClientDetailPage = lazy(() => import('../pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })));
const ContractsPage = lazy(() => import('../pages/ContractsPage').then((m) => ({ default: m.ContractsPage })));
const AffiliationsPage = lazy(() => import('../pages/affiliations/AffiliationsPage').then((m) => ({ default: m.AffiliationsPage })));
const AffiliationPage = lazy(() => import('../pages/affiliations/AffiliationPage').then((m) => ({ default: m.AffiliationPage })));
const IssuesPage = lazy(() => import('../pages/IssuesPage').then((m) => ({ default: m.IssuesPage })));
const MapPage = lazy(() => import('../pages/MapPage').then((m) => ({ default: m.MapPage })));
const ExpiriesPage = lazy(() => import('../pages/ExpiriesPage').then((m) => ({ default: m.ExpiriesPage })));
const CommissionAmountsPage = lazy(() => import('../pages/commissions/CommissionAmountsPage').then((m) => ({ default: m.CommissionAmountsPage })));
const PortalPlansPage = lazy(() => import('../pages/commissions/PortalPlansPage').then((m) => ({ default: m.PortalPlansPage })));
const MandatePlansPage = lazy(() => import('../pages/commissions/MandatePlansPage').then((m) => ({ default: m.MandatePlansPage })));
const FeasibilityPage = lazy(() => import('../pages/FeasibilityPage').then((m) => ({ default: m.FeasibilityPage })));
const PdfTemplatesPage = lazy(() => import('../pages/PdfTemplatesPage').then((m) => ({ default: m.PdfTemplatesPage })));
const TableImportPanel = lazy(() => import('../components/records/TableImportPanel').then((m) => ({ default: m.TableImportPanel })));
const ImportStatusPage = lazy(() => import('../pages/tools/ImportStatusPage').then((m) => ({ default: m.ImportStatusPage })));
const ExportPage = lazy(() => import('../pages/tools/ExportPage').then((m) => ({ default: m.ExportPage })));
const RolesPage = lazy(() => import('../pages/UsersAdminPage').then((m) => ({ default: m.RolesPage })));
const TransfersPage = lazy(() => import('../pages/settings/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const MandatesHub = lazy(() => import('../pages/mandates/MandatesHub').then((m) => ({ default: m.MandatesHub })));
const SuppliersPage = lazy(() => import('../pages/mandates/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const AgenciesPage = lazy(() => import('../pages/mandates/AgenciesPage').then((m) => ({ default: m.AgenciesPage })));
const MandatesPage = lazy(() => import('../pages/mandates/MandatesPage').then((m) => ({ default: m.MandatesPage })));
const AccessPage = lazy(() => import('../pages/mandates/AccessPage').then((m) => ({ default: m.AccessPage })));
const PortalContractsPage = lazy(() => import('../pages/PortalContractsPage').then((m) => ({ default: m.PortalContractsPage })));
const SuppliersRulesPage = lazy(() => import('../pages/SuppliersRulesPage').then((m) => ({ default: m.SuppliersRulesPage })));
const PdfUniversalPage = lazy(() => import('../pages/PdfUniversalPage').then((m) => ({ default: m.PdfUniversalPage })));
const PdaPage = lazy(() => import('../pages/PdaPage').then((m) => ({ default: m.PdaPage })));
const ModulisticaPage = lazy(() => import('../pages/ModulisticaPage').then((m) => ({ default: m.ModulisticaPage })));
const UsersAdminPage = lazy(() => import('../pages/UsersAdminPage').then((m) => ({ default: m.UsersAdminPage })));
const NewClientFromDocPage = lazy(() => import('../pages/NewClientFromDocPage').then((m) => ({ default: m.NewClientFromDocPage })));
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
  { to: '/clienti/:id/:tab?', element: <ClientRoute /> },
  { to: '/fornitori/agenzie/:key/:tab?', element: <AgencyRoute /> }
];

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
        { to: '/clienti/da-sistemare', label: tr('Da sistemare'), element: <IssuesPage /> }
      ]
    },
    {
      base: '/pratiche', label: tr('Pratiche'), icon: ClipboardList,
      pages: [
        { to: '/pratiche', label: tr('Tutte'), element: <ContractsPage />, linkFilters: true },
        { to: '/pratiche/scadenze', label: tr('Scadenze'), element: <ExpiriesPage />, linkFilters: true },
        { to: '/pratiche/portale', label: tr('Stato sul portale'), element: <PortalContractsPage />, linkFilters: true, ...portalPage }
      ]
    },
    {
      base: '/provvigioni', label: tr('Provvigioni'), icon: Euro,
      pages: [
        { to: '/provvigioni', label: tr('Importi'), element: <CommissionAmountsPage /> },
        { to: '/provvigioni/riepilogo', label: tr('Riepilogo'), element: <DashboardPage /> },
        {
          to: '/provvigioni/piani', label: tr('Piani'),
          parts: [
            { to: '/provvigioni/piani', label: tr('Piani dei mandati'), element: <MandatePlansPage /> },
            { to: '/provvigioni/piani/portale', label: tr('Piani dal portale'), element: <PortalPlansPage />, ...portalPage }
          ]
        }
      ]
    },
    {
      base: '/offerte', label: tr('Offerte'), icon: BookOpen,
      pages: [
        { to: '/offerte', label: tr('Documenti e CTE'), element: <ModulisticaPage /> },
        { to: '/offerte/verifica', label: tr('Verifica'), element: <FeasibilityPage /> },
        {
          to: '/offerte/moduli', label: tr('Moduli da compilare'),
          parts: [
            { to: '/offerte/moduli', label: tr('PDA precompilate'), element: <PdaPage /> },
            { to: '/offerte/moduli/scheda', label: tr('Scheda raccolta dati'), element: <PdfUniversalPage /> }
          ]
        }
      ]
    },
    {
      base: '/fornitori', label: tr('Fornitori e agenzie'), icon: Handshake, Hub: MandatesHub,
      pages: [
        {
          to: '/fornitori', label: tr('Fornitori'),
          parts: [
            { to: '/fornitori', label: tr('Elenco dei fornitori'), element: <SuppliersPage /> },
            { to: '/fornitori/regole', label: tr('Regole dei fornitori'), element: <SuppliersRulesPage /> }
          ]
        },
        {
          to: '/fornitori/agenzie', label: tr('Agenzie'),
          parts: [
            { to: '/fornitori/agenzie', label: tr('Elenco delle agenzie'), element: <AgenciesPage /> },
            { to: '/fornitori/agenzie/cifre', label: tr('Cifre per agenzia'), element: <AffiliationsPage /> }
          ]
        },
        { to: '/fornitori/mandati', label: tr('Mandati'), element: <MandatesPage /> },
        { to: '/fornitori/accessi', label: tr('I miei accessi'), element: <AccessPage />, ...portalPage }
      ]
    },
    {
      base: '/impostazioni', label: tr('Impostazioni'), icon: Settings,
      pages: [
        {
          to: '/impostazioni/profilo', label: tr('Profilo'),
          parts: [
            { to: '/impostazioni/profilo', label: tr('Il mio account'), element: <AccountPage /> },
            { to: '/impostazioni/profilo/preferenze', label: tr('Preferenze'), element: <PreferencesPage /> }
          ]
        },
        {
          to: '/impostazioni/azienda', label: tr('Azienda'),
          parts: [
            { to: '/impostazioni/azienda', label: tr('Organizzazione'), element: <OrgSettingsPage />, ...settings },
            { to: '/impostazioni/azienda/modelli', label: tr('Modelli PDF'), element: <PdfTemplatesPage />, ...settings },
            { to: '/impostazioni/azienda/avvisi', label: tr('Avvisi email'), element: <RemindersPage />, ...settings }
          ]
        },
        {
          to: '/impostazioni/utenti', label: tr('Utenti'),
          parts: [
            { to: '/impostazioni/utenti', label: tr('Elenco degli utenti'), element: <UsersAdminPage />, ...users },
            { to: '/impostazioni/utenti/ruoli', label: tr('Ruoli e permessi'), element: <RolesPage />, ...users },
            { to: '/impostazioni/utenti/passaggio', label: tr('Passaggio clienti'), element: <TransfersPage />, hidden: !can(user, 'clients.assign') }
          ]
        },
        {
          to: '/impostazioni/dati', label: tr('Dati'),
          parts: [
            { to: '/impostazioni/dati/copie', label: tr('Copie di sicurezza'), element: <BackupSettingsPage />, hidden: !can(user, 'backup.manage') },
            { to: '/impostazioni/dati/importa', label: tr('Importa clienti'), element: <TableImportPanel /> },
            { to: '/impostazioni/dati/stati', label: tr('Aggiorna stati da file'), element: <ImportStatusPage /> },
            { to: '/impostazioni/dati/esporta', label: tr('Esporta'), element: <ExportPage /> },
            { to: '/impostazioni/dati/registro', label: tr('Registro attività'), element: <AuditLogPage />, hidden: !can(user, 'audit.view') }
          ]
        },
        { to: '/impostazioni/moduli', label: tr('Moduli'), element: <ModulesPage />, ...settings },
        {
          to: '/impostazioni/informazioni', label: tr('Informazioni'),
          parts: [
            { to: '/impostazioni/informazioni', label: tr('Informazioni e crediti'), element: <CreditsPage /> },
            { to: '/impostazioni/informazioni/riferimenti', label: tr('Riferimenti'), element: <SourcesPage /> }
          ]
        }
      ]
    }
  ];
}
