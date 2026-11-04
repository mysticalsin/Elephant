import { block, PRIVACY_NOTE, renderHtml, renderText, type EmailContent } from './layout.js';

export function staffCodeEmail(input: { appOrigin: string; code: string }): EmailContent {
  const intro = 'Use this code to sign in to Vision.';
  const expiry = 'It expires in 10 minutes.';
  const ignore = "If you didn't ask for this, ignore this email.";
  return {
    subject: 'Your Vision sign-in code',
    html: renderHtml({
      appOrigin: input.appOrigin,
      preheader: `Your sign-in code is ${input.code}`,
      privacyNote: PRIVACY_NOTE.staff,
      blocks: [
        block.heading('Your sign-in code'),
        block.paragraph(intro),
        block.code(input.code),
        block.paragraph(expiry),
        block.paragraph(ignore, true),
      ],
    }),
    text: renderText(['Your sign-in code', intro, input.code, expiry, ignore], PRIVACY_NOTE.staff),
  };
}
