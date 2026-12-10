import type { Metadata } from "next";
import { PolicyDraft } from "@/components/policy-draft";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Delivery policy | Sangro",
};

export default function DeliveryPolicyPage() {
  return (
    <Storefront headerOnly>
      <PolicyDraft
        title="Delivery policy"
        description="Delivery and farm-gate pickup information for Sangro orders."
      />
    </Storefront>
  );
}
