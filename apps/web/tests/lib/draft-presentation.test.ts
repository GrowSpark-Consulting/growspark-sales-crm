import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_ASSISTANT_NAME } from "@growspark/shared";
import {
  DRAFT_COPY,
  LANGUAGE_STORAGE_KEY,
  characterCount,
  defaultTemplateName,
  draftSubtitle,
  isGenerateShortcut,
  logTitle,
  nextFollowUpText,
  purposesFor,
  readDraftLanguage,
  redactionNotice,
  shortDay,
  taskSubject,
  templatePurpose,
  writeDraftLanguage,
} from "@/lib/draft-presentation";

/** D175: the draft panel's words and small rules. */

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("draft presentation helpers", () => {
  it("the title and button follow the assistant's name", () => {
    expect(DRAFT_COPY.title).toBe(`Draft with ${AI_ASSISTANT_NAME}`);
    expect(DRAFT_COPY.understood).toBe(`${AI_ASSISTANT_NAME} understood`);
  });

  it("subtitle: the lead and its company, the deal and its contact, a plain word while loading", () => {
    expect(draftSubtitle("lead", { name: "Meera Iyer", companyName: "Iyer Textiles", contactName: null })).toBe("Meera Iyer · Iyer Textiles");
    expect(draftSubtitle("lead", { name: "Meera Iyer", companyName: null, contactName: null })).toBe("Meera Iyer");
    expect(draftSubtitle("deal", { name: "Rao Foods automation", companyName: "Rao Foods", contactName: "Asha Rao" })).toBe("Rao Foods automation · Asha Rao");
    expect(draftSubtitle("deal", { name: "Rao Foods automation", companyName: "Rao Foods", contactName: null })).toBe("Rao Foods automation · Rao Foods");
    expect(draftSubtitle("deal", undefined)).toBe("Deal");
  });

  it("Ctrl+Enter or Cmd+Enter, nothing else", () => {
    const key = (extra: Partial<KeyboardEvent>) => ({ key: "Enter", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });
    expect(isGenerateShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isGenerateShortcut(key({ metaKey: true }))).toBe(true);
    expect(isGenerateShortcut(key({}))).toBe(false);
    expect(isGenerateShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isGenerateShortcut(key({ key: "j", ctrlKey: true }))).toBe(false);
  });

  it("what will be removed from a pasted message", () => {
    expect(redactionNotice({ emails: 0, phones: 0 })).toBeNull();
    expect(redactionNotice({ emails: 1, phones: 0 })).toBe(`1 email address will be removed before ${AI_ASSISTANT_NAME} reads it.`);
    expect(redactionNotice({ emails: 2, phones: 3 })).toBe(`2 email addresses and 3 phone numbers will be removed before ${AI_ASSISTANT_NAME} reads it.`);
  });

  it("character count, Indian grouping", () => {
    expect(characterCount(1234)).toBe("1,234/4,000");
  });

  it("log titles per channel and mode", () => {
    expect(logTitle("EMAIL", "NEW", "Quote")).toBe("Email sent: Quote");
    expect(logTitle("EMAIL", "REPLY", " ")).toBe("Reply sent");
    expect(logTitle("WHATSAPP", "NEW", "x")).toBe("WhatsApp message sent");
    expect(logTitle("WHATSAPP", "REPLY", "x")).toBe("WhatsApp reply sent");
  });

  it("template purpose and default name", () => {
    expect(templatePurpose("REPLY", "FOLLOW_UP")).toBe("REPLY");
    expect(templatePurpose("NEW", "FOLLOW_UP")).toBe("FOLLOW_UP");
    expect(defaultTemplateName("Subject line", "Body")).toBe("Subject line");
    expect(defaultTemplateName("", "Hi Meera, thanks for the quick reply today")).toBe("Hi Meera, thanks for the quick");
  });

  it("dates and the follow-up reason, from the API's code", () => {
    expect(shortDay("2026-12-04")).toBe("Fri, 4 Dec");
    expect(shortDay("2027-01-01")).toBe("Fri, 1 Jan");
    expect(nextFollowUpText({ workingDays: 1, basis: "STANDARD" })).toBe("in 1 working day");
    expect(nextFollowUpText({ workingDays: 5, basis: "COLD_LEAD" })).toBe("in 5 working days, a little later because this lead is cold");
    expect(nextFollowUpText({ workingDays: 2, basis: "QUOTATION_EXPIRY" })).toBe("in 2 working days, before the quotation expires");
  });

  it("task subjects", () => {
    expect(taskSubject("lead", "Meera Iyer")).toBe("Follow up with Meera Iyer");
    expect(taskSubject("deal", "Rao Foods automation")).toBe("Follow up: Rao Foods automation");
    expect(taskSubject("lead", null)).toBe("Follow up with this lead");
  });

  it("purposes: After a quotation only on deals", () => {
    expect(purposesFor("lead").map((option) => option.value)).toEqual(["FIRST_REPLY", "FOLLOW_UP", "MEETING_FOLLOW_UP"]);
    expect(purposesFor("deal").map((option) => option.value)).toContain("PROPOSAL_FOLLOW_UP");
  });

  it("the remembered language: English unless a known value is saved; blocked storage is English too", () => {
    expect(readDraftLanguage()).toBe("ENGLISH");
    writeDraftLanguage("HINDI");
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("HINDI");
    expect(readDraftLanguage()).toBe("HINDI");
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, "hinglish");
    expect(readDraftLanguage()).toBe("ENGLISH");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readDraftLanguage()).toBe("ENGLISH");
    expect(() => writeDraftLanguage("TAMIL")).not.toThrow();
  });
});
