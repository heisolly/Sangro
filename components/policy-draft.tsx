import Link from "next/link";

export function PolicyDraft({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <main className="policy-draft-page" id="main-content" tabIndex={-1}>
      <p className="eyebrow">DRAFT — NOT YET APPROVED</p>
      <h1>{title}</h1>
      <p>{description}</p>
      <p>
        This page is a placeholder. Sangro will publish the approved policy
        before launch. Please contact Sangro for current order support.
      </p>
      <Link href="/shop">Return to the market</Link>
    </main>
  );
}
