import { Download } from "lucide-react";
import { useState } from "react";
import { Feedback } from "../../components/common";
import { Button } from "../../components/ui/button";
import type { Group } from "../../lib/api";
import { calendarDate } from "../../lib/format";
import { downloadGroupMovementsCsv } from "../../lib/group-movements-csv";

export function expiresSoon(group: Group) {
  // Both dates are computed in the group's timezone by the server.
  return Date.parse(group.expires_on) - Date.parse(group.today) <= 3 * 86400000;
}

export function SummaryDownload({
  group,
  urgent = false,
  primary = false,
}: {
  group: Group;
  urgent?: boolean;
  primary?: boolean;
}) {
  const [error, setError] = useState<unknown>();
  return (
    <section className="card stack-small">
      <h2 className="text-base">Guarda las cuentas</h2>
      {urgent && (
        <p className="notice" role="status">
          Eliminación prevista el {calendarDate(group.expires_on)}. Descarga el
          resumen antes de esa fecha.
        </p>
      )}
      <p className="muted">
        El CSV incluye una fila por persona y movimiento. Al cerrar el grupo se
        eliminan sus datos.
      </p>
      <Button
        variant={primary ? "default" : "outline"}
        onClick={() => {
          setError(undefined);
          try {
            downloadGroupMovementsCsv(group);
          } catch {
            setError(
              "No se pudo descargar el CSV. Inténtalo de nuevo antes de salir.",
            );
          }
        }}
      >
        <Download size={18} aria-hidden="true" />
        Descargar CSV
      </Button>
      <Feedback error={error} />
    </section>
  );
}
