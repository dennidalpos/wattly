export type SupportKind = 'bug' | 'support' | 'idea';

export type AnnotTool = 'arrow' | 'rect' | 'highlight' | 'pen' | 'text' | 'blur';

export interface Point { x: number; y: number }

export interface AnnotationShape {
  id: string;
  tool: AnnotTool;
  color: string;
  size: number;
  points: Point[];
  text?: string;
  number?: number;
}

export interface AreaSpec {
  route: string;
  pageTitle: string;
  capturedAt: string;
  viewport: { width: number; height: number };
  crop: { x: number; y: number; width: number; height: number; widthPct: number; heightPct: number };
  fullScreen: boolean;
  source: 'capture' | 'paste' | 'upload';
  /** Solo etichette/ruoli UI strutturali (mai valori di input o dati cliente). */
  uiElements: string[];
  theme: string;
  density: string;
  userAgent: string;
}

export interface CapturedShot {
  id: string;
  baseDataUrl: string;
  annotatedDataUrl: string;
  width: number;
  height: number;
  shapes: AnnotationShape[];
  caption: string;
  spec: AreaSpec;
}

export const ANNOT_COLORS = [
  '#dc2626', // rosso
  '#ea580c', // arancio
  '#ca8a04', // giallo ocra
  '#16a34a', // verde
  '#0284c7', // azzurro
  '#0f172a'  // scuro
] as const;

export const ANNOT_SIZES = [2, 4, 7] as const;
