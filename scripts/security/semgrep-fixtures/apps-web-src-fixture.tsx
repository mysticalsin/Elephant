// Fixture for .semgrep.yml (web rules). Never compiled.
declare const el: any, html: string;
// ruleid: vision-dangerously-set-inner-html
export const A = () => <div dangerouslySetInnerHTML={{ __html: html }} />;
// ruleid: vision-dangerously-set-inner-html
el.innerHTML = html;
// ok: vision-dangerously-set-inner-html
export const B = () => <div>{html}</div>;
