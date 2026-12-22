"use client";

import SignedTransferSlipsPanel from "./signed-transfer-slips-panel";
type Option = { id: string; label: string };
/** Un seul formulaire : le bon signé déclenche le vrai transfert FEFO idempotent. */
export default function TransferForm({ articles, sites }: { articles: Option[]; sites: Option[] }) {
  return <SignedTransferSlipsPanel articles={articles} sites={sites} />;
}
