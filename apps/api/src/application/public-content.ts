import { ControlRejected } from "./control-policy.js";

export function assertPublicContent(
  value: unknown,
  isCredential: (value: string) => boolean,
  configuration = false,
): void {
  if (
    typeof value === "string" &&
    (isCredential(value) ||
      /(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(value))
  )
    throw new ControlRejected(422, "SECRET_PAYLOAD");
  if (Array.isArray(value))
    value.forEach((item) =>
      assertPublicContent(item, isCredential, configuration),
    );
  else if (value !== null && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      if (
        configuration &&
        ["auth_secret", "auth_username_secret"].includes(key)
      ) {
        if (
          item !== null &&
          (typeof item !== "string" || !/^CONNECTOR_[A-Z0-9_]+$/.test(item))
        )
          throw new ControlRejected(422, "SECRET_PAYLOAD");
        continue;
      }
      if (configuration && key === "header_secrets") {
        if (
          !item ||
          typeof item !== "object" ||
          Array.isArray(item) ||
          Object.values(item).some(
            (ref) =>
              typeof ref !== "string" || !/^CONNECTOR_[A-Z0-9_]+$/.test(ref),
          )
        )
          throw new ControlRejected(422, "SECRET_PAYLOAD");
        continue;
      }
      if (
        /(?:^|[_.-])(?:password|secret|credential|credentials|token|pin|api_key)(?:$|[_.-])/i.test(
          key,
        )
      )
        throw new ControlRejected(422, "SECRET_PAYLOAD");
      assertPublicContent(item, isCredential, configuration);
    }
}
