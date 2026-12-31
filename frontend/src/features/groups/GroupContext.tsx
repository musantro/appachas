import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Feedback, Loading } from "../../components/common";
import { Button } from "../../components/ui/button";
import {
  forgetPendingEntry,
  pendingEntry,
  rememberEntryToken,
} from "../../lib/access";
import { ApiError, api, type Group } from "../../lib/api";
import { entryPaths, groupPath, groupScreen } from "../../lib/format";
import { tokenPattern } from "../migration/migration";
import { ClaimIdentity } from "./ClaimIdentity";

const GroupContext = createContext<{ groupId: string; group: Group } | null>(
  null,
);

export function useGroup() {
  const context = useContext(GroupContext);
  if (!context) throw new Error("Missing group context");
  return context;
}

export const groupKey = (groupId: string) => ["group", groupId] as const;

export function GroupUnavailable({
  incompleteLinkHint,
}: {
  incompleteLinkHint?: string;
}) {
  return (
    <section className="card narrow-page empty-state">
      <div className="empty-icon">
        <ArrowLeft size={28} aria-hidden="true" />
      </div>
      <h1>
        {incompleteLinkHint ? "Falta parte del enlace" : "Grupo no disponible"}
      </h1>
      <p>
        {incompleteLinkHint ??
          "El enlace no es válido o el grupo ya se ha cerrado o eliminado. Comprueba el enlace con la persona que lo compartió."}
      </p>
      <Button asChild>
        <Link to="/">
          {incompleteLinkHint ? "Volver al inicio" : "Crear un nuevo grupo"}
        </Link>
      </Button>
    </section>
  );
}

function SessionRequired({ inactive }: { inactive: boolean }) {
  return (
    <section className="card narrow-page empty-state">
      <h1>
        {inactive
          ? "Esta sesión ya no es válida"
          : "No hay sesión en este navegador"}
      </h1>
      <p>
        {inactive
          ? "Puede que el creador haya liberado tu identidad o que la hayas cambiado en otra pestaña."
          : "Prueba en el navegador donde elegiste tu nombre. Si borraste las cookies o usaste una ventana privada, tu nombre puede seguir ocupado."}
      </p>
      <p>
        Vuelve a abrir la invitación original. Si tu nombre sigue ocupado, pide
        al creador que lo libere en Opciones. Si creaste el grupo, usa tu enlace
        privado.
      </p>
      <Button asChild variant="outline">
        <Link to="/">Volver al inicio</Link>
      </Button>
    </section>
  );
}

export function GroupBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  useLayoutEffect(() => {
    // Keep the entry fragment only in the mounted route during exchange.
    if (location.hash) window.history.replaceState(null, "", "/g");
  }, [location.hash]);
  let entryToken = "";
  try {
    entryToken = decodeURIComponent(location.hash.slice(1));
  } catch {
    return <GroupUnavailable />;
  }
  if (entryToken) {
    if (!tokenPattern.test(entryToken)) return <GroupUnavailable />;
    return <GroupEntry key={entryToken} token={entryToken} />;
  }
  const groupId = new URLSearchParams(location.search).get("group");
  if (!groupId) {
    if (location.pathname === entryPaths.member)
      return (
        <GroupUnavailable incompleteLinkHint="Abre la invitación completa, incluida la parte que empieza por #. Si ya elegiste tu nombre, usa el mismo navegador." />
      );
    if (location.pathname === entryPaths.creator)
      return (
        <GroupUnavailable incompleteLinkHint="Abre el enlace privado completo que guardaste al crear el grupo. No lo compartas con nadie." />
      );
    return <GroupUnavailable />;
  }
  const pending = pendingEntry(groupId);
  if (pending) return <GroupEntry key={pending} token={pending} />;
  return (
    <GroupSession key={groupId} groupId={groupId}>
      {children}
    </GroupSession>
  );
}

function GroupEntry({ token }: { token: string }) {
  const entryId = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const metadata = useQuery({
    queryKey: ["entry-metadata", entryId],
    queryFn: () => api.metadata(token),
    retry: false,
  });
  function finishSession(group: Group) {
    forgetPendingEntry(group.id);
    if (metadata.data?.access_role)
      rememberEntryToken(group.id, token, metadata.data.access_role);
    queryClient.setQueryData(groupKey(group.id), group);
    navigate(groupPath(group.id, groupScreen(location.pathname).slice(2)), {
      replace: true,
      state: null,
    });
  }
  const session = useMutation({
    mutationFn: (groupId: string) => api.startSession(token, groupId),
    onSuccess: (result) => finishSession(result.group),
  });
  const started = useRef(false);
  const start = session.mutate;
  useEffect(() => {
    if (metadata.data && !started.current) {
      started.current = true;
      window.history.replaceState(null, "", groupPath(metadata.data.id));
      start(metadata.data.id);
    }
  }, [metadata.data, start]);
  if (metadata.error instanceof ApiError && metadata.error.status === 404)
    return <GroupUnavailable />;
  if (metadata.error)
    return (
      <div className="narrow-page stack">
        <Feedback error={metadata.error} />
        <Button onClick={() => void metadata.refetch()}>
          Volver a intentar
        </Button>
      </div>
    );
  if (metadata.isPending) return <Loading label="Abriendo el enlace…" />;
  if (
    session.error instanceof ApiError &&
    session.error.code === "identity_required"
  )
    return (
      <ClaimIdentity
        token={token}
        metadata={metadata.data}
        inactive={session.error.fields.session === "inactive"}
        refreshing={metadata.isFetching}
        onRefresh={() => metadata.refetch()}
        onClaimed={finishSession}
      />
    );
  if (session.error instanceof ApiError && session.error.status === 404)
    return <GroupUnavailable />;
  if (session.error)
    return (
      <div className="narrow-page stack">
        <Feedback error={session.error} />
        <Button onClick={() => start(metadata.data.id)}>
          Volver a intentar
        </Button>
      </div>
    );
  return <Loading label="Preparando tu acceso…" />;
}

function GroupSession({
  groupId,
  children,
}: {
  groupId: string;
  children: ReactNode;
}) {
  const query = useQuery({
    queryKey: groupKey(groupId),
    queryFn: () => api.group(groupId),
    retry: (count, error) =>
      !(
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500
      ) && count < 1,
  });
  if (query.error instanceof ApiError && query.error.status === 404)
    return <GroupUnavailable />;
  if (
    query.error instanceof ApiError &&
    query.error.code === "identity_required"
  )
    return (
      <SessionRequired inactive={query.error.fields.session === "inactive"} />
    );
  if (query.isPending) return <Loading />;
  if (query.error)
    return (
      <div className="narrow-page stack">
        <Feedback error={query.error} />
        <Button onClick={() => void query.refetch()}>Volver a intentar</Button>
      </div>
    );
  return (
    <GroupContext.Provider value={{ groupId, group: query.data }}>
      {children}
    </GroupContext.Provider>
  );
}
