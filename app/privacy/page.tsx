import type { Metadata } from "next";
import { PolicyDraft } from "@/components/policy-draft";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Privacy policy | Sangro",
};

export default function PrivacyPage() {
  return (
    <Storefront headerOnly>
      <PolicyDraft
        title="Privacy policy"
        description="How Sangro handles information in the marketplace."
      />
    </Storefront>
  );
}
