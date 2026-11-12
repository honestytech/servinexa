import {
  faFacebookMessenger,
  faWhatsapp,
  faTelegram,
  faInstagram,
  faViber,
  faLine,
  faWeixin,
  faApple,
  faSlack,
  faDiscord,
  faMicrosoft,
  faGoogle,
} from "@fortawesome/free-brands-svg-icons";
import {
  Hash,
  MessagesSquare,
  MessageSquareText,
  PhoneCall,
  Mail,
  AppWindow,
  BellRing,
  Bot,
  MessageCircleMore,
  type LucideIcon,
} from "lucide-react";
import type { PublicChannel } from "../lib/public-channels";
export type { PublicChannel } from "../lib/public-channels";

const icons: Record<PublicChannel, typeof faWhatsapp | LucideIcon> = {
  web_chat: MessagesSquare,
  ussd: Hash,
  whatsapp: faWhatsapp,
  messenger: faFacebookMessenger,
  sms: MessageSquareText,
  phone: PhoneCall,
  telegram: faTelegram,
  instagram: faInstagram,
  viber: faViber,
  line: faLine,
  wechat: faWeixin,
  apple_business: faApple,
  rcs: MessageCircleMore,
  slack: faSlack,
  teams: faMicrosoft,
  discord: faDiscord,
  google_chat: faGoogle,
  email: Mail,
  in_app: AppWindow,
  push: BellRing,
  agents: Bot,
};

export default function PublicChannelIcon({
  channel,
  size = 24,
}: {
  channel: PublicChannel;
  size?: number;
}) {
  const Icon = icons[channel];
  if ("icon" in Icon) {
    const [width, height, , , paths] = Icon.icon;
    return (
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        focusable="false"
        data-channel-icon={channel}
        fill="currentColor"
      >
        {(Array.isArray(paths) ? paths : [paths]).map((path) => (
          <path key={path} d={path} />
        ))}
      </svg>
    );
  }
  return <Icon size={size} aria-hidden="true" data-channel-icon={channel} />;
}
