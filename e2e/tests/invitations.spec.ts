import { expect, test } from "../support";

test("incomplete invitations explain how to reopen the right link without looking up a group", async ({
  page,
}) => {
  let apiCalls = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiCalls++;
  });
  for (const [path, advice] of [
    ["/grupo/entrar", "el mismo navegador"],
    ["/grupo/privado", "No lo compartas"],
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Falta parte del enlace" }),
    ).toBeVisible();
    await expect(page.getByText(advice, { exact: false })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Volver al inicio" }),
    ).toHaveAttribute("href", "/");
  }
  await page.goto("/grupo/entrar#invalid");
  await expect(
    page.getByRole("heading", { name: "Grupo no disponible" }),
  ).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  expect(apiCalls).toBe(0);
});

test("entry routes have private static previews and keep credentials out of page requests", async ({
  groups,
  page,
  request,
}) => {
  const created = await groups.create();
  const member = new URL(created.memberUrl);
  const creator = new URL(created.creatorUrl);
  expect([member.origin, creator.origin]).toEqual([
    groups.origin,
    groups.origin,
  ]);
  expect([member.pathname, creator.pathname]).toEqual([
    "/grupo/entrar",
    "/grupo/privado",
  ]);
  expect([member.search, creator.search]).toEqual(["", ""]);
  const secrets = [member.hash.slice(1), creator.hash.slice(1)];
  expect(secrets.every((token) => /^[A-Za-z0-9_-]{43}$/.test(token))).toBe(
    true,
  );
  const safe = (value: string) =>
    secrets.every((token) => !value.includes(token));
  const html = await (await request.get("/")).text();
  for (const path of ["/g", member.pathname, creator.pathname]) {
    const preview = await request.get(path, {
      headers: { "User-Agent": "TelegramBot (like TwitterBot)" },
    });
    expect(preview.status()).toBe(200);
    const body = await preview.text();
    expect(
      body === html &&
        safe(body) &&
        !body.includes(created.group.name) &&
        !body.includes(created.group.id),
    ).toBe(true);
    expect(body.includes('rel="canonical" href="https://appachas.es/"')).toBe(
      true,
    );
    expect(body.includes('property="og:site_name" content="Appachas"')).toBe(
      true,
    );
    expect(
      body.includes('name="twitter:card" content="summary_large_image"'),
    ).toBe(true);
    expect(
      body.includes(
        'property="og:image" content="https://appachas.es/appachas.png"',
      ),
    ).toBe(true);
  }
  const image = await request.get("/appachas.png");
  expect(image.headers()["content-type"]).toContain("image/png");
  const png = await image.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  const privateRequests: boolean[] = [];
  page.on("request", (r) =>
    privateRequests.push(safe(r.url()) && safe(r.headers().referer ?? "")),
  );
  await page.goto(
    created.creatorUrl.replace("/grupo/privado", "/grupo/entrar"),
  );
  await expect(page.getByText("Eres el creador")).toBeVisible();
  expect(new URL(page.url()).hash.length).toBe(0);
  expect(privateRequests.length > 0 && privateRequests.every(Boolean)).toBe(
    true,
  );
  await page.getByRole("link", { name: "Compartir grupo" }).click();
  await expect(page.getByLabel("Enlace de creador")).toBeVisible();
  await expect(page.getByLabel("Enlace de integrantes")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Compartir invitación" }),
  ).toHaveCount(0);
});

test("www keeps a validated path and alternate hosts never create or redeem links", async ({
  baseURL,
  page,
  request,
}) => {
  test.skip(
    !baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname),
    "Local host simulation only",
  );
  const token = "t".repeat(43);
  const destinations: string[] = [];
  const apiCalls: string[] = [];
  // Fulfil every document and asset locally. Never contact an actual alternate domain.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/")) {
      apiCalls.push(url.pathname);
      return route.abort();
    }
    if (url.origin === "https://appachas.es") {
      destinations.push(url.pathname);
      return route.fulfill({
        contentType: "text/html",
        body: "<title>Destino</title>",
      });
    }
    if (
      !["https://preview.example", "https://www.appachas.es"].includes(
        url.origin,
      )
    )
      return route.abort();
    return route.fulfill({ response: await request.get(url.pathname) });
  });
  for (const path of ["/", `/grupo/entrar#${token}`]) {
    await page.goto("https://preview.example" + path);
    await expect(
      page.getByRole("heading", { name: /dominio oficial/ }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Crear grupo" })).toHaveCount(
      0,
    );
    expect(new URL(page.url()).hash.length).toBe(0);
  }
  await page.goto(`https://www.appachas.es/grupo/entrar#${token}`);
  await expect(page).toHaveTitle("Destino");
  expect(destinations).toEqual(["/grupo/entrar"]);
  expect(new URL(page.url()).hash.slice(1) === token).toBe(true);
  expect(apiCalls).toEqual([]);
});
