import 'katex/dist/katex.min.css';
// A selection copied out of a reply carries each formula as its TeX.
import 'katex/contrib/copy-tex';
import katex from 'katex';
import { useLayoutEffect, useRef, useState } from 'react';

/**
 * One formula of a reply. KaTeX builds its elements itself, so no markup is
 * injected; with `trust` off its commands reach no address and set no class or
 * style. TeX it cannot read, or a formula still arriving, is shown as written.
 */
export default function MathView({
  tex,
  display,
  source,
}: {
  tex: string;
  display: boolean;
  source: string;
}) {
  const place = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    try {
      katex.render(tex, place.current!, {
        displayMode: display,
        throwOnError: true,
        // Japanese inside a formula is common in a reply, and no reason to warn.
        strict: 'ignore',
        trust: false,
        maxSize: 40,
        maxExpand: 500,
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [tex, display]);
  return (
    <>
      <span ref={place} hidden={failed} />
      {failed && <code className="reply-math-source">{source}</code>}
    </>
  );
}
