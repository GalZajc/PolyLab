// Whether the tutorial is offered when PolyLab opens, and where it was left. Separate from its steps, which are loaded only when needed.
const STORAGE_KEY = 'polylab-tutorial-v1';

interface StoredTutorial {
  isHidden: boolean; // finished, or not to be shown again
  step: string | null; // id of the step to continue with
}

export function loadTutorialState(): StoredTutorial {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    return { isHidden: stored?.isHidden === true, step: typeof stored?.step === 'string' ? stored.step : null };
  } catch {
    return { isHidden: false, step: null };
  }
}

export function saveTutorialState(state: StoredTutorial) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Without storage the tutorial is simply offered again.
  }
}
