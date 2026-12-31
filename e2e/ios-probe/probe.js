// Only served on loopback by the simulator test server. No production hooks.
(async () => {
  const phase = document.currentScript.dataset.phase;
  const entry = location.hash.slice(1);
  if (
    !entry &&
    (phase !== "incomplete" || location.pathname !== "/grupo/privado")
  )
    return; // A restored tab isn't a new invitation.
  const text = (s) => document.body?.innerText.includes(s);
  const el = (s) => document.querySelector(s);
  const wait = async (label, fn) => {
    for (let i = 0; i < 300; i++) {
      if (fn()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error(label);
  };
  const require = (ok, name) => {
    if (!ok) throw Error(name);
  };
  const reply = async (result) =>
    fetch("/qa/finish/" + phase, {
      method: "POST",
      body: JSON.stringify({
        result,
        width: innerWidth,
        height: innerHeight,
        safari:
          /iPhone/.test(navigator.userAgent) &&
          /Version\/.*Mobile\/.*Safari\//.test(navigator.userAgent),
        share: typeof navigator.share === "function",
        secure: isSecureContext,
        version: navigator.userAgent.match(/Version\/([0-9.]+)/)?.[1],
      }),
    });
  async function checkLayout() {
    await document.fonts.ready;
    require(innerWidth > 300 &&
      document.documentElement.scrollWidth <= innerWidth + 1, "overflow");
    require(!location.hash && !document.cookie, "client-privacy");
    if (entry)
      require(!JSON.stringify([
        history.state,
        location.href,
        localStorage,
        sessionStorage,
        document.referrer,
      ]).includes(entry), "storage");
    const findings = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    });
    require(findings.violations.length === 0, "accessibility");
  }
  try {
    if (phase === "incomplete") {
      await wait("incomplete", () => text("Falta parte del enlace"));
      require(text("No lo compartas con nadie"), "private-hint");
    } else if (phase === "creator") {
      await wait("creator", () => text("Eres el creador"));
    } else if (phase === "revoked") {
      await wait("inactive", () => text("Tu sesión anterior ya no es válida"));
      require(!el("input[type=radio]:checked"), "no-selection");
    } else {
      if (phase === "recover") {
        await wait("recovery", () => text("¿Tu nombre está ocupado?"));
        await checkLayout();
        const option = () => document.querySelectorAll("input[type=radio]")[1];
        require(option().disabled &&
          !!el("input[type=radio]:enabled"), "mixed");
        const summary = el("details summary");
        const box = summary.getBoundingClientRect();
        require(box.top >= 0 && box.bottom <= innerHeight, "help-visibility");
        require(text("exactamente appachas.es") &&
          text("códigos SMS"), "domain");
        summary.click();
        await wait("instructions", () => text("Liberar identidad"));
        await checkLayout();
        require((await fetch("/qa/release", { method: "POST" })).ok, "release");
        el("details button").click();
        await wait("refresh", () => !option().disabled);
        require(document.activeElement === el("fieldset"), "focus");
        require(!el("input[type=radio]:checked") &&
          el("button[type=submit]").disabled, "no-selection");
        option().click();
        await wait("claim", () => !el("button[type=submit]").disabled);
        el("button[type=submit]").click();
      }
      await wait("identity", () => text("Hola, Bruno"));
      require(!text("Eres el creador"), "wrong-role");
    }
    await checkLayout();
    await reply("pass");
  } catch (e) {
    await reply(/^[a-z-]+$/.test(e.message) ? e.message : "javascript");
  }
})();
