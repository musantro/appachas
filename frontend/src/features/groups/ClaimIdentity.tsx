import { useMutation } from "@tanstack/react-query";
import { Info, RefreshCw } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Avatar, Feedback, Field, PageHeading } from "../../components/common";
import { Button } from "../../components/ui/button";
import { ApiError, api, type Group, type Metadata } from "../../lib/api";
import { dateRange } from "../../lib/format";

export function ClaimIdentity({
  token,
  metadata,
  inactive,
  refreshing,
  onRefresh,
  onClaimed,
}: {
  token: string;
  metadata: Metadata;
  inactive: boolean;
  refreshing: boolean;
  onRefresh: () => Promise<unknown>;
  onClaimed: (group: Group) => void;
}) {
  const memberList = useRef<HTMLFieldSetElement>(null);
  const [memberId, setMemberId] = useState("");
  const [alias, setAlias] = useState("");
  const claim = useMutation({
    mutationFn: () =>
      api.claimInitial(token, metadata.id, {
        member_id: memberId,
        ...(alias.trim() ? { alias: alias.trim() } : {}),
      }),
    onSuccess: (result) => {
      onClaimed(result.group);
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.code === "member_already_claimed"
      ) {
        setMemberId("");
        void onRefresh();
      }
    },
  });
  const group = metadata;
  const available = group.members.filter((member) => !member.claimed);
  const canClaim =
    available.some((member) => member.id === memberId) &&
    !refreshing &&
    !claim.isPending;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (canClaim) claim.mutate();
  }
  return (
    <div className="narrow-page">
      <PageHeading
        eyebrow="Invitación de Appachas"
        title={group.name}
        description={`${dateRange(group.start_date, group.end_date)} · ${group.members.length} integrantes`}
      />
      <form className="card stack" onSubmit={submit}>
        <div>
          <h2>¿Quién eres?</h2>
          <p className="muted mt-2">
            Elige solo tu nombre. Tu sesión se guarda en este navegador.
          </p>
        </div>
        {inactive && (
          <p className="notice" role="status">
            Tu sesión anterior ya no es válida. Comprueba si tu nombre está
            disponible.
          </p>
        )}
        <div className="info-inline">
          <Info size={18} aria-hidden="true" />
          <p>
            Comprueba que el dominio sea exactamente{" "}
            <strong>appachas.es</strong>. Appachas nunca pide contraseñas,
            tarjetas, códigos SMS ni transferencias. El enlace permite acceder
            al grupo, pero no verifica quién eres.
          </p>
        </div>
        {group.members.some(
          (member) => member.claimed && !member.is_creator,
        ) && (
          <details className="recovery" open={available.length === 0}>
            <summary>
              {available.length === 0
                ? "Todas las identidades están ocupadas"
                : "¿Tu nombre está ocupado?"}
            </summary>
            <p>
              Prueba en el navegador donde entraste. Cambiar de dispositivo o
              borrar las cookies no libera tu nombre.
            </p>
            <p>
              Si has perdido el acceso, pide al creador que elija{" "}
              <strong>Liberar identidad</strong> en Opciones. Después actualiza
              la lista y vuelve a elegir tu nombre.
            </p>
            <Button
              type="button"
              variant={available.length ? "outline" : "default"}
              disabled={refreshing || claim.isPending}
              onClick={() => {
                claim.reset();
                setMemberId("");
                setAlias("");
                memberList.current?.focus();
                void onRefresh();
              }}
            >
              <RefreshCw size={17} aria-hidden="true" />
              {refreshing ? "Actualizando…" : "Actualizar integrantes"}
            </Button>
          </details>
        )}
        <fieldset ref={memberList} tabIndex={-1} aria-busy={refreshing}>
          <legend>Integrantes del grupo</legend>
          <div className="member-selector">
            {group.members.map((member) => (
              <label key={member.id} className="member-option">
                <input
                  type="radio"
                  name="identity"
                  value={member.id}
                  checked={memberId === member.id}
                  disabled={member.claimed || claim.isPending}
                  onChange={() => {
                    setMemberId(member.id);
                    claim.reset();
                  }}
                />
                <Avatar alias={member.alias} />
                <span className="member-label">
                  {member.alias}
                  <span className="caption">
                    {member.claimed ? "Ocupado" : "Disponible"}
                    {member.is_creator ? " · Creador" : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Feedback error={claim.error} />
        {available.length > 0 && (
          <>
            <Field
              id="claim-alias"
              label="Tu alias (opcional)"
              hint="Si lo cambias, todo el grupo verá este nombre."
            >
              <input
                id="claim-alias"
                value={alias}
                onChange={(event) => setAlias(event.target.value)}
                placeholder="Puedes mantener el nombre actual"
                autoComplete="nickname"
              />
            </Field>
            <Button type="submit" disabled={!canClaim}>
              {claim.isPending
                ? "Guardando tu identidad…"
                : "Confirmar identidad"}
            </Button>
          </>
        )}
      </form>
    </div>
  );
}
