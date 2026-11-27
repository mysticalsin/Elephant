import { block, PRIVACY_NOTE, renderHtml, renderText, type EmailContent } from './layout.js';

/** The code a visitor types to open a shared landing document. The link itself is not emailed. */
export function landingCodeEmail(input: { appOrigin: string; code: string }): EmailContent {
  const heading = 'Your code to open the page';
  const intro = 'Enter this code on the page. The link was copied, not emailed.';
  const expiry = 'It expires in 10 minutes.';
  const ignore = "If you didn't ask for this, ignore this email.";
  return {
    subject: heading,
    html: renderHtml({
      appOrigin: input.appOrigin,
      preheader: `Your code is ${input.code}`,
      privacyNote: PRIVACY_NOTE.viewer,
      blocks: [
        block.heading(heading),
        block.paragraph(intro),
        block.code(input.code),
        block.paragraph(expiry),
        block.paragraph(ignore, true),
      ],
    }),
    text: renderText([heading, intro, input.code, expiry, ignore], PRIVACY_NOTE.viewer),
  };
}
