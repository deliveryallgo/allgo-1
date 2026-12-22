export interface ThemeInitScriptOptions {
  defaultTheme?: string;
  storageKey?: string;
  attributes?: readonly string[];
  themes?: readonly string[];
  enableSystem?: boolean;
  enableColorScheme?: boolean;
  forcedTheme?: string;
}

/**
 * Generates an inline blocking script for the Server Component `<head>` so the
 * saved theme is applied before first paint without rendering a `<script>` tag
 * inside a React 19 Client Component (which triggers a console error with `next-themes`).
 */
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function buildThemeInitScript({
  defaultTheme = 'light',
  storageKey = 'theme',
  attributes = ['class', 'data-theme'],
  themes = ['light', 'dark'],
  enableSystem = false,
  enableColorScheme = true,
  forcedTheme,
}: ThemeInitScriptOptions = {}): string {
  return `(function(){try{var d=document.documentElement,a=${safeJson(attributes)},t=${safeJson(themes)},k=${safeJson(storageKey)},def=${safeJson(defaultTheme)},f=${safeJson(forcedTheme ?? null)},sys=${safeJson(enableSystem)},cs=${safeJson(enableColorScheme)};var v=f;if(!v){var s=null;try{s=localStorage.getItem(k)}catch(e){}v=s||def}if(v==='system'&&sys){v=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}for(var i=0;i<a.length;i++){var attr=a[i];if(attr==='class'){for(var j=0;j<t.length;j++){d.classList.remove(t[j])}if(v)d.classList.add(v)}else if(v){d.setAttribute(attr,v)}}if(cs&&(v==='light'||v==='dark')){d.style.colorScheme=v}}catch(e){}})();`;
}
