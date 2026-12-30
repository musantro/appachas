import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, Plus, Users, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Avatar, Feedback, Field } from "../../components/common";
import { Button } from "../../components/ui/button";
import { rememberEntryLinks } from "../../lib/access";
import { api } from "../../lib/api";
import { entryUrl, groupPath, localDate } from "../../lib/format";
import { groupKey } from "../groups/GroupContext";

export function CreateGroup() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [start, setStart] = useState(localDate());
  const [end, setEnd] = useState(localDate(1));
  const [members, setMembers] = useState([
    { key: "first", alias: "" },
    { key: "second", alias: "" },
  ]);
  const [creator, setCreator] = useState("first");
  const [validation, setValidation] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: api.createGroup,
    onSuccess: (result) => {
      rememberEntryLinks(result.group.id, {
        memberUrl: entryUrl(result.member_token, "member"),
        creatorUrl: entryUrl(result.creator_token, "creator"),
      });
      queryClient.setQueryData(groupKey(result.group.id), result.group);
      navigate(groupPath(result.group.id, "/share"));
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    setValidation({});
    function invalid(id: string, message: string) {
      setValidation({ [id]: message });
      document.getElementById(id)?.focus();
    }
    const aliases = members.map((member) => member.alias.trim());
    if (!name.trim() || [...name.trim()].length > 20)
      return invalid(
        "group-name",
        "Escribe un nombre de entre 1 y 20 caracteres.",
      );
    if (!start || start < localDate())
      return invalid("start-date", "El inicio debe ser desde hoy.");
    if (!end || end <= localDate() || start > end)
      return invalid(
        "end-date",
        "El inicio debe ser desde hoy y el fin desde mañana, sin ser anterior al inicio.",
      );
    for (const [index, alias] of aliases.entries()) {
      if (!alias || [...alias].length > 20)
        return invalid(
          `member-${members[index].key}`,
          "Escribe un nombre de entre 1 y 20 caracteres.",
        );
      if (
        aliases
          .slice(0, index)
          .some(
            (other) => other.toLocaleLowerCase() === alias.toLocaleLowerCase(),
          )
      )
        return invalid(
          `member-${members[index].key}`,
          "Los nombres de los integrantes deben ser diferentes.",
        );
    }
    create.mutate({
      name: name.trim(),
      start_date: start,
      end_date: end,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      members: aliases,
      creator_index: members.findIndex((member) => member.key === creator),
    });
  }

  return (
    <div className="create-layout">
      <section className="intro">
        <h1>
          Cuentas claras, <span>a pachas.</span>
        </h1>
        <p className="intro-description">
          Crea un grupo, comparte el enlace y apuntad los gastos. Veréis quién
          paga a quién, sin registro.
        </p>
        <div className="example-split">
          <h2>Una cena entre tres</h2>
          <div className="example-total">
            <span>Lucía pagó</span>
            <strong className="amount-total">36,00 €</strong>
          </div>
          <p>Os tocan 12,00 € por persona.</p>
          <ul aria-label="Ejemplo de liquidación">
            {["Dani", "Pau"].map((name) => (
              <li key={name}>
                <Avatar alias={name} small />
                <span>{name} paga a Lucía</span>
                <strong className="amount">12,00 €</strong>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="card create-card" aria-labelledby="create-title">
        <h2 id="create-title">Nuevo grupo</h2>
        <form className="stack" onSubmit={submit} noValidate>
          <Field
            id="group-name"
            label="Nombre del grupo"
            hint={[...name].length > 15 ? "Máximo 20 caracteres." : undefined}
            error={validation["group-name"]}
          >
            <input
              id="group-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              placeholder="Ej. Escapada a Lisboa"
              autoComplete="off"
            />
          </Field>
          <div className="form-grid">
            <Field
              id="start-date"
              label="Fecha de inicio"
              error={validation["start-date"]}
            >
              <input
                id="start-date"
                type="date"
                value={start}
                min={localDate()}
                onChange={(event) => setStart(event.target.value)}
                required
              />
            </Field>
            <Field
              id="end-date"
              label="Fecha de fin"
              error={validation["end-date"]}
            >
              <input
                id="end-date"
                type="date"
                value={end}
                min={start > localDate(1) ? start : localDate(1)}
                onChange={(event) => setEnd(event.target.value)}
                required
              />
            </Field>
          </div>
          <fieldset className="stack-small">
            <legend>
              <Users size={16} aria-hidden="true" className="inline mr-2" />{" "}
              ¿Quiénes os apuntáis?
            </legend>
            {members.map((member, index) => (
              <div className="member-input-row" key={member.key}>
                <Field
                  id={`member-${member.key}`}
                  label={`Integrante ${index + 1}`}
                  hint={
                    [...member.alias].length > 15
                      ? "Máximo 20 caracteres."
                      : undefined
                  }
                  error={validation[`member-${member.key}`]}
                >
                  <input
                    id={`member-${member.key}`}
                    value={member.alias}
                    onChange={(event) =>
                      setMembers(
                        members.map((item) =>
                          item.key === member.key
                            ? { ...item, alias: event.target.value }
                            : item,
                        ),
                      )
                    }
                    required
                    autoComplete="off"
                    placeholder={
                      index === 0 ? "Tu nombre" : "Nombre del integrante"
                    }
                  />
                </Field>
                {members.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="icon-button"
                    aria-label={`Quitar integrante ${index + 1}`}
                    onClick={() => {
                      setMembers(
                        members.filter((item) => item.key !== member.key),
                      );
                      if (creator === member.key)
                        setCreator(
                          members[0].key === member.key
                            ? members[1].key
                            : members[0].key,
                        );
                    }}
                  >
                    <X size={18} />
                  </Button>
                )}
              </div>
            ))}
            {members.length < 50 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  setMembers([
                    ...members,
                    { key: crypto.randomUUID(), alias: "" },
                  ])
                }
              >
                <Plus size={16} aria-hidden="true" /> Añadir integrante
              </Button>
            )}
          </fieldset>
          <Field
            id="creator"
            label="¿Quién eres tú?"
            hint="Serás la persona creadora y podrás administrar el grupo."
          >
            <select
              id="creator"
              value={creator}
              onChange={(event) => setCreator(event.target.value)}
            >
              {members.map((member, index) => (
                <option key={member.key} value={member.key}>
                  {member.alias.trim() || `Integrante ${index + 1}`}
                </option>
              ))}
            </select>
          </Field>
          <Feedback error={create.error} />
          <Button
            type="submit"
            disabled={create.isPending}
            className="full-width"
          >
            {create.isPending ? "Creando el grupo…" : "Crear grupo"}
            <ArrowRight size={16} aria-hidden="true" />
          </Button>
          <div className="info-inline">
            <CalendarDays size={18} aria-hidden="true" />
            <p>
              Los datos caducan después del plan. Podrás guardar el resumen
              antes de cerrar.
            </p>
          </div>
        </form>
      </section>
    </div>
  );
}
