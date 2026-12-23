import { lazy, Suspense } from 'react';

// KaTeX and its fonts load with the first formula a reply shows.
const MathView = lazy(() => import('./MathView'));

/** A formula in a reply's line, or set apart on its own. */
export function ReplyMath(props: { tex: string; display: boolean; source: string }) {
  return (
    <span className={props.display ? 'reply-math apart' : 'reply-math'}>
      <Suspense fallback={<code className="reply-math-source">{props.source}</code>}>
        <MathView {...props} />
      </Suspense>
    </span>
  );
}
