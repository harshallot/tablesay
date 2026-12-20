import { staffConfigured } from "./pin";
import { StaffView } from "./StaffView";
import "./staff.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tablesay · Staff", robots: { index: false, follow: false } };

export default function ServerPage() {
  return (
    <main className="staff-view">
      <header><h1>Tablesay staff</h1><a href="/">Back to table</a></header>
      {staffConfigured() ? <StaffView /> : <p role="status">Staff actions are unavailable. Ask the manager to set up the staff PIN.</p>}
    </main>
  );
}
