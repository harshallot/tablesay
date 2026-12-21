// Evaluation only: runs the stage A inputs against /api/v4/turn on a deploy preview and prints the replies, so they
// can be recorded as fixtures. Built into deploy previews only (netlify.toml); a 404 everywhere else.
import { notFound } from "next/navigation";
import EvalRunner from "./EvalRunner";

export const metadata = { robots: { index: false, follow: false } };

export default function EvalPage() {
  if (process.env.NEXT_PUBLIC_TABLESAY_EVAL !== "1" || process.env.NEXT_PUBLIC_TABLESAY_V4 !== "1") notFound();
  return <EvalRunner />;
}
