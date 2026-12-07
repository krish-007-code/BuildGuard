import type { ReactNode } from 'react';
import {
  Building2,
  Camera,
  FileText,
  Hammer,
  LayoutDashboard,
  ScanLine,
} from 'lucide-react';
import type { SimpleTabId, VisualStyle } from '../../stores/useWorkstationStore';

export const SIMPLE_TABS: Array<{ id: SimpleTabId; label: string; icon: ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'projects', label: 'Projects', icon: <Building2 className="w-4 h-4" /> },
  { id: 'build-ai', label: 'Build AI', icon: <Hammer className="w-4 h-4" /> },
  { id: 'scan-compare', label: 'Scan & Compare', icon: <ScanLine className="w-4 h-4" /> },
  { id: 'defect-vision', label: 'DefectVision', icon: <Camera className="w-4 h-4" /> },
  { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
];

export const STATUS_BADGES: Record<string, { label: string; color: string; pill: string }> = {
  match: {
    label: 'Match (<=5mm)',
    color: '#166534',
    pill: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-700/30',
  },
  minor: {
    label: 'Minor (>5..25mm)',
    color: '#9A3412',
    pill: 'bg-[var(--amber-soft)] text-[var(--amber-accent)] border-[var(--amber-border)]',
  },
  critical: {
    label: 'Critical (>25mm)',
    color: '#991B1B',
    pill: 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border-rose-700/30',
  },
  missing: {
    label: 'Missing',
    color: '#7A4200',
    pill: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
  },
  uncertain: {
    label: 'Uncertain',
    color: '#57544C',
    pill: 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-thin)]',
  },
};

export const VIEW_MODE_PRESETS: Array<{ label: string; style: VisualStyle; split?: boolean }> = [
  { label: 'Overlay', style: 'Overlay' },
  { label: 'Split', style: 'Deviation Heatmap', split: true },
  { label: 'Heatmap', style: 'Deviation Heatmap' },
  { label: 'BIM', style: 'Realistic' },
  { label: '3D Scan', style: 'Point Cloud' },
  { label: 'Wireframe', style: 'Wireframe' },
];
