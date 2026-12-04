// Which Settings section is open. The phone menu sets it before Settings has opened.
let pending = null;
export const SECTION_EVENT = 'iom-open-section';
export function openSettingsSection(id) { pending = id; window.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: id })); }
export function takeSettingsSection(fallback) { const id = pending || fallback; return id; }
