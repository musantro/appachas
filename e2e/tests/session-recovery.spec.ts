import { devices, type Page } from "@playwright/test";
import { expect, test } from "../support";

async function claim(page: Page) {
  await page.getByRole("radio", { name: /Bruno/ }).check();
  await page.getByRole("button", { name: "Confirmar identidad" }).click();
  await expect(
    page.getByRole("link", { name: "Movimientos", exact: true }),
  ).toBeVisible();
}

test("mobile recovery stays in reach when another name is still available", async ({
  groups,
  page,
}) => {
  const created = await groups.create();
  const previous = await groups.member(created);
  await previous.write("POST", "/claims", {
    member_id: created.group.members[1].id,
  });

  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(created.memberUrl);
  const bruno = page.getByRole("radio", { name: /Bruno/ });
  await expect(bruno).toBeDisabled();
  await expect(page.getByRole("radio", { name: /Carla/ })).toBeEnabled();
  const help = page.getByText("¿Tu nombre está ocupado?", { exact: true });
  await expect(help).toBeInViewport({ ratio: 1 });
  await help.click();
  await expect(
    page.getByText("Liberar identidad", { exact: true }),
  ).toBeVisible();

  const member = (await created.creator.read()).members[1];
  await created.creator.write("POST", `/members/${member.id}/release`, {
    version: member.version,
  });
  await page.getByRole("button", { name: "Actualizar integrantes" }).click();
  await expect(bruno).toBeEnabled();
  await expect(
    page.getByRole("group", { name: "Integrantes del grupo" }),
  ).toBeFocused();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Confirmar identidad" }),
  ).toBeDisabled();
  await claim(page);
  await expect(page.getByText("Hola, Bruno", { exact: true })).toBeVisible();
});

for (const engine of ["webkit", "chromium"] as const) {
  test(`${engine}: a persistent profile reopens, recovers after cookie loss and respects release`, async ({
    groups,
    playwright,
  }, info) => {
    test.skip(
      !["127.0.0.1", "localhost"].includes(new URL(groups.origin).hostname),
      "Local synthetic profiles only",
    );
    const created = await groups.create({ members: ["Ana", "Bruno"] });
    const profile = info.outputPath("isolated-profile");
    const launch = () =>
      playwright[engine].launchPersistentContext(profile, {
        ...devices[engine === "webkit" ? "iPhone 13" : "Pixel 7"],
        baseURL: groups.origin,
      });
    let context = await launch();
    try {
      let page = await context.newPage();
      // A misleading path cannot change the role attached to a member token.
      await page.goto(
        created.memberUrl.replace("/grupo/entrar", "/grupo/privado"),
      );
      await expect(page.getByRole("radio", { name: /Ana/ })).toBeDisabled();
      expect(new URL(page.url()).hash.length).toBe(0);
      const response = page.waitForResponse((r) =>
        r.url().endsWith("/api/group/claims"),
      );
      await claim(page);
      const cookie = (await (await response).headerValue("set-cookie")) ?? "";
      expect(
        /;\s*HttpOnly/i.test(cookie) && /;\s*SameSite=Strict/i.test(cookie),
      ).toBe(true);
      expect(
        /;\s*Max-Age=31622400/i.test(cookie) &&
          /;\s*Path=\/api(?:;|$)/i.test(cookie),
      ).toBe(true);
      expect(/;\s*Domain=/i.test(cookie)).toBe(false);
      const clean = page.url();
      expect(new URL(clean).pathname).toBe("/g");
      await context.close();
      context = await launch();
      page = await context.newPage();
      // Reopen the invitation from a different site, as in a web messenger.
      await page.route("https://messages.test/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<a href="${created.memberUrl}">Appachas</a>`,
        }),
      );
      await page.goto("https://messages.test/");
      await page.getByRole("link", { name: "Appachas" }).click();
      await expect(
        page.getByText("Hola, Bruno", { exact: true }),
      ).toBeVisible();
      expect(page.url() === clean).toBe(true);
      const session = await context.request.get("/api/group", {
        headers: { "X-Appachas-Group": created.group.id },
      });
      expect((await session.json()).role).toBe("member");
      await context.clearCookies();
      await page.goto(clean);
      await expect(
        page.getByRole("heading", { name: "No hay sesión en este navegador" }),
      ).toBeVisible();
      await page.goto(created.memberUrl);
      await expect(page.getByRole("radio", { name: /Bruno/ })).toBeDisabled();
      await expect(
        page.getByText("Todas las identidades están ocupadas"),
      ).toBeVisible();
      const release = async () => {
        const member = (await created.creator.read()).members[1];
        await created.creator.write("POST", `/members/${member.id}/release`, {
          version: member.version,
        });
      };
      await release();
      await page
        .getByRole("button", { name: "Actualizar integrantes" })
        .click();
      await expect(page.getByRole("radio", { name: /Bruno/ })).toBeEnabled();
      await claim(page);
      await release();
      await page.goto(clean);
      await expect(
        page.getByRole("heading", { name: "Esta sesión ya no es válida" }),
      ).toBeVisible();
      await page.goto(created.memberUrl);
      await expect(
        page.getByText(/Tu sesión anterior ya no es válida/),
      ).toBeVisible();
      await expect(page.getByRole("radio", { name: /Bruno/ })).toBeEnabled();
      const cleanState = await page.evaluate(
        (token) =>
          !JSON.stringify([
            localStorage,
            sessionStorage,
            history.state,
            location.href,
          ]).includes(token),
        created.memberToken,
      );
      expect(cleanState).toBe(true);
    } finally {
      await context.close();
    }
  });
}
