import { describe, it, expect } from "bun:test";
import { analyzeButtonWording, analyzeModalText } from "../../src/analyzers/wording.js";
import type { ConsentButton } from "../../src/types.js";
import { getLocale } from "../../src/locales/index.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeButton(
  type: ConsentButton["type"],
  text: string,
  overrides: Partial<ConsentButton> = {},
): ConsentButton {
  return {
    type,
    text,
    selector: `button:has-text("${text}")`,
    isVisible: true,
    boundingBox: { x: 0, y: 0, width: 120, height: 40 },
    fontSize: 14,
    backgroundColor: "rgb(0,0,0)",
    textColor: "rgb(255,255,255)",
    contrastRatio: 21,
    clickDepth: 1,
    ...overrides,
  };
}

// ── analyzeButtonWording ─────────────────────────────────────────────────────

describe("analyzeButtonWording", () => {
  describe("clear labels — no issues", () => {
    it("raises no issue for explicit Accept / Reject buttons", () => {
      const buttons = [makeButton("accept", "Accept all"), makeButton("reject", "Reject all")];
      const result = analyzeButtonWording(buttons);
      expect(result.issues).toHaveLength(0);
      expect(result.hasPositiveActionForAccept).toBe(true);
      expect(result.hasExplicitRejectOption).toBe(true);
    });

    it("raises no issue when a preferences button replaces reject", () => {
      const buttons = [
        makeButton("accept", "Accept all"),
        makeButton("preferences", "Manage preferences"),
      ];
      const result = analyzeButtonWording(buttons);
      const noRejectIssue = result.issues.find((i) => i.type === "no-reject-button");
      expect(noRejectIssue).toBeUndefined();
    });
  });

  describe("misleading-wording on accept button", () => {
    it.each(["ok", "OK", "Got it", "Continue", "J'ai compris", "D'accord", "Proceed"])(
      'flags "%s" as misleading accept label',
      (text) => {
        const buttons = [makeButton("accept", text), makeButton("reject", "Refuse")];
        const result = analyzeButtonWording(buttons);
        const issue = result.issues.find((i) => i.type === "misleading-wording");
        expect(issue).toBeDefined();
        expect(issue?.severity).toBe("warning");
      },
    );

    it("does NOT flag explicit Accept all label", () => {
      const buttons = [makeButton("accept", "Accept all cookies")];
      const result = analyzeButtonWording(buttons);
      const issue = result.issues.find((i) => i.type === "misleading-wording");
      expect(issue).toBeUndefined();
    });
  });

  describe("no-reject-button", () => {
    it("raises critical issue when no reject or preferences button is present", () => {
      const buttons = [makeButton("accept", "Accept all")];
      const result = analyzeButtonWording(buttons);
      const issue = result.issues.find((i) => i.type === "no-reject-button");
      expect(issue).toBeDefined();
      expect(issue?.severity).toBe("critical");
      expect(result.hasExplicitRejectOption).toBe(false);
    });

    it("raises critical issue when button list is empty", () => {
      const result = analyzeButtonWording([]);
      const issue = result.issues.find((i) => i.type === "no-reject-button");
      expect(issue).toBeDefined();
    });
  });

  describe("indirect reject — refusal implied, not stated", () => {
    it.each([
      "Continuer sans accepter",
      "Continue without accepting",
      "Continue without consent",
      "Proceed without accepting",
      "Continuar sin aceptar",
      "Continua senza accettare",
      "Weiter ohne akzeptieren",
    ])('flags "%s" as indirect reject (warning)', (text) => {
      const buttons = [makeButton("accept", "Accept all"), makeButton("reject", text)];
      const result = analyzeButtonWording(buttons);
      expect(result.hasIndirectRejectLabel).toBe(true);
      const issue = result.issues.find(
        (i) => i.type === "misleading-wording" && i.severity === "warning",
      );
      expect(issue).toBeDefined();
    });

    it("does NOT flag an explicit Reject button as indirect", () => {
      const buttons = [makeButton("accept", "Accept all"), makeButton("reject", "Reject all")];
      const result = analyzeButtonWording(buttons);
      expect(result.hasIndirectRejectLabel).toBe(false);
    });

    it("does NOT flag 'Tout refuser' as indirect", () => {
      const buttons = [makeButton("accept", "Tout accepter"), makeButton("reject", "Tout refuser")];
      const result = analyzeButtonWording(buttons);
      expect(result.hasIndirectRejectLabel).toBe(false);
    });

    it("returns hasIndirectRejectLabel: false when there is no reject button", () => {
      const buttons = [makeButton("accept", "Accept all")];
      const result = analyzeButtonWording(buttons);
      expect(result.hasIndirectRejectLabel).toBe(false);
    });
  });

  describe("fake reject — close/dismiss button disguised as reject", () => {
    it.each(["×", "✕", "close", "Fermer", "dismiss", "skip"])(
      'flags "%s" reject button as misleading (fake reject)',
      (text) => {
        const buttons = [makeButton("accept", "Accept all"), makeButton("reject", text)];
        const result = analyzeButtonWording(buttons);
        const issue = result.issues.find(
          (i) => i.type === "misleading-wording" && i.severity === "critical",
        );
        expect(issue).toBeDefined();
      },
    );
  });
});

// ── analyzeModalText ─────────────────────────────────────────────────────────

describe("analyzeModalText", () => {
  const FULL_TEXT = `
    We use cookies to improve your experience. The purposes include analytics and advertising.
    Third-party partners and vendors process data on our behalf.
    Cookies are retained for a period of 13 months. You can withdraw your consent at any time.
  `;

  it("finds no missing info when all required elements are present", () => {
    const result = analyzeModalText(FULL_TEXT);
    expect(result.missingInfo).toHaveLength(0);
    expect(result.issues).toHaveLength(0);
  });

  it("reports missing purposes when no purpose keyword is found", () => {
    const text = "We use cookies. Third-party partners. 13 months. Withdraw consent.";
    const result = analyzeModalText(text);
    expect(result.missingInfo).toContain("purposes");
    expect(result.issues.some((i) => i.type === "missing-info")).toBe(true);
  });

  it("reports missing third-parties when no partner keyword is found", () => {
    const text = "We use cookies for analytics purposes. 13 months. Withdraw consent.";
    const result = analyzeModalText(text);
    expect(result.missingInfo).toContain("third-parties");
  });

  it("reports missing duration when no retention keyword is found", () => {
    // Avoid words containing "an" (e.g. "analytics") — the /an(s)?/ pattern would false-positive
    const text = "We use cookies for security purposes. Third-party partners. Withdraw consent.";
    const result = analyzeModalText(text);
    expect(result.missingInfo).toContain("duration");
  });

  it("reports missing withdrawal when no withdraw keyword is found", () => {
    const text = "We use cookies for analytics purposes. Third-party partners. 13 months.";
    const result = analyzeModalText(text);
    expect(result.missingInfo).toContain("withdrawal");
  });

  it("reports all four missing items on an empty modal text", () => {
    const result = analyzeModalText("");
    expect(result.missingInfo).toEqual(
      expect.arrayContaining(["purposes", "third-parties", "duration", "withdrawal"]),
    );
    expect(result.issues).toHaveLength(4);
  });

  it("accepts French keywords for purposes (finalité)", () => {
    const text =
      "Finalité : améliorer votre expérience. Partenaires. 13 mois. Retrait du consentement.";
    const result = analyzeModalText(text);
    expect(result.missingInfo).not.toContain("purposes");
    expect(result.missingInfo).not.toContain("third-parties");
    expect(result.missingInfo).not.toContain("duration");
    expect(result.missingInfo).not.toContain("withdrawal");
  });
});

describe("Finnish consent wording", () => {
  it("flags 'Jatka ilman hyväksymistä' as an indirect reject label", () => {
    const result = analyzeButtonWording([makeButton("reject", "Jatka ilman hyväksymistä")]);
    expect(result.hasIndirectRejectLabel).toBe(true);
  });

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const INFO_CASES: Array<[string, string]> = [
    ["tarkoituksiin", "purposes"],
    ["mainontakumppania", "third-parties"],
    ["kumppaneiden", "third-parties"],
    ["kolmannet osapuolet", "third-parties"],
    ["kolmansille osapuolille", "third-parties"],
    ["kolmansien osapuolten", "third-parties"],
    ["muuttaa", "withdrawal"],
    ["peruuttaa", "withdrawal"],
    ["peruutan", "withdrawal"],
  ];

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the start of the text", (stem, key) => {
    const result = analyzeModalText(`${cap(stem)} sivusto`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the end of the text", (stem, key) => {
    const result = analyzeModalText(`Sivusto ${cap(stem)}`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each([
    "Käytämme evästeitä",
    "Käytämme evästeitä. Muut evästeet ovat välttämättömiä sivuston toiminnalle.",
  ])("reports all three concepts missing for '%s'", (text) => {
    const result = analyzeModalText(text);
    expect(result.missingInfo).toEqual(
      expect.arrayContaining(["purposes", "third-parties", "withdrawal"]),
    );
  });
});

describe("Swedish consent wording", () => {
  it("flags 'Fortsätt utan att godkänna' as an indirect reject label", () => {
    const result = analyzeButtonWording([makeButton("reject", "Fortsätt utan att godkänna")]);
    expect(result.hasIndirectRejectLabel).toBe(true);
  });

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const INFO_CASES: Array<[string, string]> = [
    ["ändamål", "purposes"],
    ["våra partners", "third-parties"],
    ["samarbetspartners", "third-parties"],
    ["tredje part", "third-parties"],
    ["ändra", "withdrawal"],
    ["återkalla", "withdrawal"],
    ["dra tillbaka", "withdrawal"],
  ];

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the start of the text", (stem, key) => {
    const result = analyzeModalText(`${cap(stem)} webbplatsen`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the end of the text", (stem, key) => {
    const result = analyzeModalText(`Webbplatsen ${cap(stem)}`);
    expect(result.missingInfo).not.toContain(key);
  });

  it("finds decomposed (NFD) text", () => {
    const result = analyzeModalText("Vi använder cookies för ändamål".normalize("NFD"));
    expect(result.missingInfo).not.toContain("purposes");
  });

  it.each([
    "Genom att acceptera cookies godkänner du att Vend och våra 47 partners kan använda cookies",
    "Vend och våra 5 partners kan använda cookies",
  ])("finds partners with a count in between ('%s')", (text) => {
    const result = analyzeModalText(text);
    expect(result.missingInfo).not.toContain("third-parties");
  });

  it.each([
    "Vi använder cookies",
    "Vi använder cookies. Andra cookies är nödvändiga för att webbplatsen ska fungera.",
  ])("reports all three concepts missing for '%s'", (text) => {
    const result = analyzeModalText(text);
    expect(result.missingInfo).toEqual(
      expect.arrayContaining(["purposes", "third-parties", "withdrawal"]),
    );
  });
});

describe("Norwegian consent wording", () => {
  it("flags 'Fortsett uten å godta' as an indirect reject label", () => {
    const result = analyzeButtonWording([makeButton("reject", "Fortsett uten å godta")]);
    expect(result.hasIndirectRejectLabel).toBe(true);
  });

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const INFO_CASES: Array<[string, string]> = [
    ["formål", "purposes"],
    ["partnere", "third-parties"],
    ["tredjepart", "third-parties"],
    ["partnar", "third-parties"],
    ["endre", "withdrawal"],
    ["trekke tilbake", "withdrawal"],
    ["trekke samtykket tilbake", "withdrawal"],
    ["trekkje tilbake", "withdrawal"],
  ];

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the start of the text", (stem, key) => {
    const result = analyzeModalText(`${cap(stem)} nettstedet`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the end of the text", (stem, key) => {
    const result = analyzeModalText(`Nettstedet ${cap(stem)}`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each([
    "Vi bruker cookies",
    "Vi bruker cookies. Andre cookies er nødvendige for at nettstedet skal fungere.",
  ])("reports all three concepts missing for '%s'", (text) => {
    const result = analyzeModalText(text);
    expect(result.missingInfo).toEqual(
      expect.arrayContaining(["purposes", "third-parties", "withdrawal"]),
    );
  });

  it("does not match 'endre' inside French 'rendre'", () => {
    const result = analyzeModalText("Vous pouvez rendre visite");
    expect(result.missingInfo).toContain("withdrawal");
  });
});

describe("Danish consent wording", () => {
  it("flags 'Fortsæt uden at acceptere' as an indirect reject label", () => {
    const result = analyzeButtonWording([makeButton("reject", "Fortsæt uden at acceptere")]);
    expect(result.hasIndirectRejectLabel).toBe(true);
  });

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const INFO_CASES: Array<[string, string]> = [
    ["formål", "purposes"],
    ["reklamepartnere", "third-parties"],
    ["tredjepart", "third-parties"],
    ["ændre", "withdrawal"],
    ["tilbagekalde", "withdrawal"],
    ["trække samtykket tilbage", "withdrawal"],
  ];

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the start of the text", (stem, key) => {
    const result = analyzeModalText(`${cap(stem)} hjemmesiden`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each(INFO_CASES)("finds the stem '%s' (%s) at the end of the text", (stem, key) => {
    const result = analyzeModalText(`Hjemmesiden ${cap(stem)}`);
    expect(result.missingInfo).not.toContain(key);
  });

  it.each([
    "Vi bruger cookies",
    "Vi bruger cookies. Andre cookies er nødvendige for at hjemmesiden fungerer.",
  ])("reports all three concepts missing for '%s'", (text) => {
    const result = analyzeModalText(text);
    expect(result.missingInfo).toEqual(
      expect.arrayContaining(["purposes", "third-parties", "withdrawal"]),
    );
  });

  it("Danish partner stems do not match German 'Partnerentwicklung'", () => {
    const patterns = getLocale("da")!.info["third-parties"];
    expect(patterns.some((r) => r.test("Partnerentwicklung und Marketing"))).toBe(false);
  });

  it.each([
    "We have partnered with a few companies. We use cookies for analytics purposes. 13 months. Withdraw consent.",
    "Unser Partnernetzwerk verwendet Cookies. We use cookies for analytics purposes. 13 months. Withdraw consent.",
    "Wir nutzen Cookies in unserer Partnerebene. We use cookies for analytics purposes. 13 months. Withdraw consent.",
  ])(
    "Norwegian partner stems do not make other-language text report third-parties as present: %s",
    (text) => {
      expect(analyzeModalText(text).missingInfo).toContain("third-parties");
    },
  );
});
