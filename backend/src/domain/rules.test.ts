import { describe, expect, it } from "vitest";
import { parseCsv, UNCLOSED_QUOTE } from "./csv";
import {
  availableForLoan, daysOverdue, dueInDays, forecastDays, formatSequence, itemCode, loanActions, loanDisplayStatus, monthsBetween, purchaseActions, reorderQuantity, returnFloor,
  safeCell, sequenceKey, stockStatus, suggestCode, totalsByItem, warrantyState
} from "./rules";

const admin = { id: 1, role: "Admin" as const };
const admin2 = { id: 2, role: "Admin" as const };
const staff = { id: 3, role: "Staff" as const };
const staff2 = { id: 4, role: "Staff" as const };

describe("stock status (BR-25)", () => {
  it("is Out at zero, Low at or under minimum, Safe above", () => {
    expect(stockStatus(0, 5)).toBe("Out");
    expect(stockStatus(5, 5)).toBe("Low");
    expect(stockStatus(1, 5)).toBe("Low");
    expect(stockStatus(6, 5)).toBe("Safe");
    expect(stockStatus(1, 0)).toBe("Safe");
  });
});

describe("available for loan (BR-07)", () => {
  it("is stock minus reserved, never below zero", () => {
    expect(availableForLoan(10, 4)).toBe(6);
    expect(availableForLoan(10, 0)).toBe(10);
    expect(availableForLoan(3, 5)).toBe(0);
  });
});

describe("loan display status and overdue (BR-12)", () => {
  it("is Overdue only when Borrowed past the expected date", () => {
    expect(loanDisplayStatus("Borrowed", "2026-10-24", "2026-10-25")).toBe("Overdue");
    expect(loanDisplayStatus("Borrowed", "2026-10-25", "2026-10-25")).toBe("Borrowed");
    expect(loanDisplayStatus("Approved", "2026-10-01", "2026-10-25")).toBe("Approved");
  });
  it("counts overdue days for Borrowed loans only", () => {
    expect(daysOverdue("Borrowed", "2026-10-20", "2026-10-25")).toBe(5);
    expect(daysOverdue("Borrowed", "2026-10-30", "2026-10-25")).toBe(0);
    expect(daysOverdue("Completed", "2026-10-20", "2026-10-25")).toBe(0);
  });
});

describe("due soon (v1.3)", () => {
  it("covers a Borrowed loan due today up to 3 days ahead, and nothing else", () => {
    const due = (expected: string) => dueInDays("Borrowed", expected, "2026-12-30");
    expect(["2026-12-29", "2026-12-30", "2027-01-02", "2027-01-03"].map(due)).toEqual([null, 0, 3, null]);
    expect(dueInDays("Approved", "2026-12-30", "2026-12-30")).toBeNull();
  });
});

describe("return floor (BR-20)", () => {
  it("is the loan date, or the issue day when issued earlier", () => {
    expect(returnFloor("2026-10-10", null)).toBe("2026-10-10");
    expect(returnFloor("2026-10-10", "2026-10-08")).toBe("2026-10-08");
    expect(returnFloor("2026-10-10", "2026-10-12")).toBe("2026-10-10");
  });
});

describe("totals by item", () => {
  it("merges duplicate lines", () => {
    expect([...totalsByItem([{ itemId: 1, quantity: 2 }, { itemId: 2, quantity: 1 }, { itemId: 1, quantity: 3 }])]).toEqual([[1, 5], [2, 1]]);
  });
});

describe("loan state machine (PRD 3.2, 6.2, BR-13)", () => {
  const loan = (status: Parameters<typeof loanActions>[0]["status"], borrowerId = staff.id) => ({ status, borrowerId });
  it("lets only the borrower edit, submit or cancel a draft", () => {
    expect(loanActions(loan("Draft"), staff)).toEqual(["edit", "submit", "cancel"]);
    expect(loanActions(loan("Draft"), admin)).toEqual([]);
    expect(loanActions(loan("Draft"), staff2)).toEqual([]);
  });
  it("lets the borrower cancel a pending loan and another Admin decide it", () => {
    expect(loanActions(loan("Pending Approval"), staff)).toEqual(["cancel"]);
    expect(loanActions(loan("Pending Approval"), admin)).toEqual(["approve", "reject"]);
  });
  it("lets an Admin approve, but not reject, their own loan", () => {
    expect(loanActions(loan("Pending Approval", admin.id), admin)).toEqual(["cancel", "approve"]);
    expect(loanActions(loan("Pending Approval", admin.id), admin2)).toEqual(["approve", "reject"]);
  });
  it("gives issue, return and cancel-approved to Admin only", () => {
    expect(loanActions(loan("Approved"), admin)).toEqual(["cancel", "issue"]);
    expect(loanActions(loan("Approved"), staff)).toEqual([]);
    expect(loanActions(loan("Borrowed"), admin)).toEqual(["return"]);
    expect(loanActions(loan("Borrowed"), staff)).toEqual([]);
  });
  it("allows nothing on closed loans", () => {
    for (const s of ["Rejected", "Cancelled", "Completed"] as const) {
      expect(loanActions(loan(s), admin)).toEqual([]);
      expect(loanActions(loan(s), staff)).toEqual([]);
    }
  });
});

describe("purchase request state machine (PRD 6.2A, BR-29)", () => {
  const pr = (status: Parameters<typeof purchaseActions>[0]["status"], requesterId = staff.id, requesterRole = "Staff") => ({ status, requesterId, requesterRole });
  it("follows the same ownership rule as loans", () => {
    expect(purchaseActions(pr("Draft"), staff)).toEqual(["edit", "submit", "cancel"]);
    expect(purchaseActions(pr("Draft"), admin)).toEqual(["cancel"]); // a Staff member's draft
    expect(purchaseActions(pr("Draft", admin2.id, "Admin"), admin)).toEqual([]); // not another Admin's
    expect(purchaseActions(pr("Draft"), staff2)).toEqual([]);
    expect(purchaseActions(pr("Pending Approval"), staff)).toEqual(["cancel"]);
    expect(purchaseActions(pr("Pending Approval"), admin)).toEqual(["approve", "reject"]);
    expect(purchaseActions(pr("Pending Approval", admin.id, "Admin"), admin)).toEqual(["cancel", "approve"]);
    expect(purchaseActions(pr("Approved"), admin)).toEqual(["cancel", "receive"]);
    expect(purchaseActions(pr("Approved"), staff)).toEqual([]);
    expect(purchaseActions(pr("Received"), admin)).toEqual([]);
  });
});

describe("numbers and codes (BR-23, BR-32)", () => {
  it("formats readable numbers per prefix and month", () => {
    expect(formatSequence(sequenceKey("IN", "2026-10-25"), 1)).toBe("IN-202610-0001");
    expect(formatSequence(sequenceKey("LN", "2026-01-02"), 12345)).toBe("LN-202601-12345");
  });
  it("formats item codes with 4 digits, more after 9999", () => {
    expect(itemCode("KTR", 7)).toBe("KTR-0007");
    expect(itemCode("KTR", 10000)).toBe("KTR-10000");
    expect(itemCode("AUL-ELK", 1)).toBe("AUL-ELK-0001"); // v12: category and subcategory pair
  });
});

describe("helpers", () => {
  it("lists the months of a range across a year end", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween("2026-03", "2026-02")).toEqual([]);
  });
  it("escapes spreadsheet formulas (PRD 7.5)", () => {
    expect(safeCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(safeCell("+62 811")).toBe("'+62 811");
    expect(safeCell("-5")).toBe("'-5");
    expect(safeCell("@x")).toBe("'@x");
    expect(safeCell("Paper")).toBe("Paper");
    expect(safeCell(-5)).toBe(-5);
  });
});

describe("CSV reader (PRD 4.10)", () => {
  it("reads quotes, CRLF, BOM and semicolons", () => {
    expect(parseCsv('﻿name,unit\r\n"Pen, blue",pcs\r\n')).toEqual([["name", "unit"], ["Pen, blue", "pcs"]]);
    expect(parseCsv('name;unit\n"Say ""hi""";box\n')).toEqual([["name", "unit"], ['Say "hi"', "box"]]);
  });
  it("keeps a quote inside a field and drops blank lines", () => {
    expect(parseCsv('name\n12" ruler\n\n')).toEqual([["name"], ['12" ruler']]);
  });
  it("refuses an unclosed quote", () => {
    expect(() => parseCsv('name\n"Pen')).toThrow(UNCLOSED_QUOTE);
  });
});

describe("suggestCode (BR-33 import creates a category or subcategory)", () => {
  const none = new Set<string>();
  it("takes the first letter and the next two consonants", () => {
    expect(suggestCode("Elektronik", none)).toBe("ELK");
    expect(suggestCode("Ibadah", none)).toBe("IBD");
    expect(suggestCode("Gedung Serba Guna", none)).toBe("GDN");
  });
  it("tries other letters of the name when the code is taken, and ignores accents and digits", () => {
    expect(suggestCode("Elektronik", new Set(["ELK"]))).toBe("ELE");
    expect(suggestCode("Café 2", none)).toBe("CAF");
  });
  it("falls back to any free code for a short or letterless name", () => {
    expect(suggestCode("TV", none)).toBe("TAA");
    expect(suggestCode("123", none)).toBe("AAA");
    expect(suggestCode("Ab", new Set(["AAA"]))).toBe("AAB");
  });
});

describe("reorderQuantity (requirement 6.1)", () => {
  it("fills up to twice the minimum", () => {
    expect(reorderQuantity(3, 10)).toBe(17);
    expect(reorderQuantity(0, 5)).toBe(10);
  });
  it("is at least 1", () => {
    expect(reorderQuantity(0, 0)).toBe(1);
    expect(reorderQuantity(10, 5)).toBe(1);
  });
});

describe("forecastDays (requirement 6.2)", () => {
  it("divides the stock by the average daily out of the last 90 days, rounded down", () => {
    expect(forecastDays(71, 9)).toBe(710);
    expect(forecastDays(1, 100)).toBe(0);
    expect(forecastDays(0, 5)).toBe(0);
  });
  it("cannot be estimated without outgoing data", () => expect(forecastDays(10, 0)).toBeNull());
});

describe("warranty marks (requirement 6.4)", () => {
  it("marks ended warranties and those ending within 30 days", () => {
    expect(["2026-03-09", "2026-03-10", "2026-04-09", "2026-04-10", null].map((end) => warrantyState(end, "2026-03-10"))).toEqual(["expired", "soon", "soon", null, null]);
  });
});
