import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";

import { resetMemberAccountsForTests } from "@/lib/member-accounts.server";

afterEach(() => {
  resetMemberAccountsForTests();
});

if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}
