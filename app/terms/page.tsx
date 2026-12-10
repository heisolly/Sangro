import type { Metadata } from "next";
import { PolicyDraft } from "@/components/policy-draft";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Terms of service | Sangro",
};

export default function TermsPage() {
  return (
    <Storefront headerOnly>
      <PolicyDraft
        title="Terms of service"
        description="Terms for using the Sangro marketplace."
      />
    </Storefront>
  );
}
