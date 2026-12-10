import type { Metadata } from "next";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Create an account | Sangro",
};

export default function SignUpPage() {
  return <Storefront headerOnly initialAuthMode="sign_up" initialAuthOpen />;
}
