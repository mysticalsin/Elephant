import {
  block,
  PRIVACY_NOTE,
  present,
  renderHtml,
  renderText,
  singleLine,
  type EmailContent,
} from './layout.js';

/** The same six-digit code mail as a screening, for a document link. */
export function documentCodeEmail(input: {
  appOrigin: string;
  code: string;
  title?: string | null | undefined;
}): EmailContent {
  const title = singleLine(present(input.title) ?? 'a document');
  const heading = `Your code to open ${title}`;
  const intro = 'Enter this code on the page to download the file.';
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
