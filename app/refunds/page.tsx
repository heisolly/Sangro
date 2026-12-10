import type { Metadata } from "next";
import { PolicyDraft } from "@/components/policy-draft";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Refund policy | Sangro",
};

export default function RefundsPage() {
  return (
    <Storefront headerOnly>
      <PolicyDraft
        title="Refund policy"
        description="Refunds, cancellations, and order issue guidance."
      />
    </Storefront>
  );
}
