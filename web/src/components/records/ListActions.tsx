import { ChevronDown, Download, FileSpreadsheet, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { tr } from '../../i18n';
import { buttonClass, Menu, MenuItem, menuItemClass } from '../ui';
import { useExports } from './useExports';

/**
 * Azioni in testa a un elenco: il collegamento alla sua pagina di importazione o aggiornamento e lo scarico immediato.
 * Con `compact` su telefono stanno in un solo menu, dove la testata ha già altri pulsanti.
 */
export function ListActions({ to, label, icon: Icon, compact = false }: { to: string; label: string; icon: LucideIcon; compact?: boolean }) {
  const exports = useExports();
  const items = (
    <>
      <MenuItem onClick={exports.excel} icon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}>{tr('Tutto l\'archivio in Excel')}</MenuItem>
      <MenuItem onClick={exports.csv} icon={<Download className="w-4 h-4" aria-hidden="true" />}>{tr('Tutto l\'archivio in CSV')}</MenuItem>
    </>
  );
  return (
    <>
      {compact && (
        <span className="max-md:order-last md:hidden">
          <Menu label={tr('Altre azioni')} variant="secondary" size="md" trigger={<MoreHorizontal className="w-4 h-4" aria-hidden="true" />}>
            <Link to={to} className={menuItemClass}><Icon className="w-4 h-4" aria-hidden="true" />{label}</Link>
            {items}
          </Menu>
        </span>
      )}
      <span className={compact ? 'contents max-md:hidden' : 'contents'}>
        <Link to={to} className={buttonClass('secondary')}><Icon className="w-3.5 h-3.5" aria-hidden="true" /> {label}</Link>
        <Menu label={tr('Esporta tutto')} variant="secondary" size="md" trigger={<><Download className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Esporta tutto')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
          {items}
        </Menu>
      </span>
    </>
  );
}
