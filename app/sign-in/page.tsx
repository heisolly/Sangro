import type { Metadata } from "next";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Sign in | Sangro",
};

export default function SignInPage() {
  return <Storefront headerOnly initialAuthMode="sign_in" initialAuthOpen />;
}
