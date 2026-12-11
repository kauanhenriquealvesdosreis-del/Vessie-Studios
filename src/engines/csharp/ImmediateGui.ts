/* GUI imediata (estilo ImGui): widgets produzidos pela execução do código C#. */

export type GuiWidget =
  | { type: 'text'; label: string }
  | { type: 'button'; label: string }
  | { type: 'slider'; label: string; varName: string; value: number; min: number; max: number };

export interface GuiState {
  clickedLabel?: string | null;
  vars: Record<string, number>;
}

export function createGuiState(): GuiState {
  return { clickedLabel: null, vars: {} };
}
