"use client";

import type { ComponentPropsWithoutRef } from "react";
import { LogIn } from "lucide-react";
import { Button } from "./ui";

export default function GoogleSignInButton({
  children,
  provider = "google",
  ...props
}: Omit<ComponentPropsWithoutRef<"button">, "className" | "type"> & {
  provider?: string;
}) {
  if (provider !== "google")
    return (
      <Button
        type="button"
        className="primary full"
        icon={<LogIn />}
        {...props}
      >
        {children}
      </Button>
    );
  return (
    <button type="button" className="google-sign-in-button" {...props}>
      <img src="/images/google-signin.png" alt="" width={20} height={20} />
      <span>{children}</span>
    </button>
  );
}
