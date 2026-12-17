"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { FluentProvider } from "@fluentui/react-components";
import {
  ArrowRight,
  BookOpen,
  CircleStop,
  Copy,
  GitBranch,
  ListTree,
  TextCursorInput,
  Webhook,
} from "lucide-react";
import { useLocale } from "../lib/i18n";
import { publicDarkTheme, publicLightTheme } from "../lib/public-theme";
import usePublicTheme from "../lib/use-public-theme";
import PublicHeader from "./public-header";
import PublicFooter from "./public-footer";
import orderStatusOpenApi from "../public/docs/examples/order-status.openapi.json";
import styles from "./studio-guide.module.css";
import siteStyles from "./public-home.module.css";

const chapters = {
  start: "1. Create your first menu",
  canvas: "2. Find your way around the canvas",
  nodes: "3. Choose the right node",
  routes: "4. Write choices and connect routes",
  variables: "5. Reuse shared variables",
  answers: "6. Collect and check answers",
  decisions: "7. Route with a decision",
  integrations: "8. Connect your API",
  testing: "9. Test the whole journey",
  example: "10. Build an offers and subscriptions menu",
  publishing: "11. Save, validate and publish",
  checklist: "12. Review before handover",
  troubleshooting: "13. Troubleshoot common problems",
};
const nodeTypes = [
  [
    ListTree,
    "Menu",
    "Display a message and numbered choices. Use it for Welcome, offer lists, periods and review screens.",
  ],
  [
    TextCursorInput,
    "Collect an answer",
    "Ask for one typed answer, save it to a variable and continue. Use it for a reference, a description or a preferred date.",
  ],
  [
    GitBranch,
    "Decision",
    "Compare an existing variable with a value and choose a route. The customer does not need to choose the branch.",
  ],
  [
    Webhook,
    "API action",
    "Call a configured capability with mapped inputs and route its outputs. Adding this node alone does not connect an API.",
  ],
  [
    CircleStop,
    "End session",
    "Display the final message and close the conversation. Use an honest result, a cancellation or a safe unavailable message.",
  ],
] as const;

function Chapter({
  id,
  children,
}: {
  id: keyof typeof chapters;
  children: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t(chapters[id])}</h2>
      {children}
    </section>
  );
}

function Steps({
  items,
  ordered = false,
}: {
  items: string[];
  ordered?: boolean;
}) {
  const { t } = useLocale();
  const List = ordered ? "ol" : "ul";
  return (
    <List>
      {items.map((item) => (
        <li key={item}>{t(item)}</li>
      ))}
    </List>
  );
}

function Screenshot({
  src,
  width,
  height,
  alt,
  caption,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}) {
  const { t } = useLocale();
  return (
    <figure className={styles.screenshot}>
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${t("Open full-size screenshot")}: ${t(alt)}`}
      >
        <Image
          src={src}
          width={width}
          height={height}
          alt={t(alt)}
          unoptimized
        />
      </a>
      <figcaption>
        {t(caption)}{" "}
        <span>
          {t(
            "Screenshots show the English interface with synthetic demonstration data.",
          )}
        </span>
      </figcaption>
    </figure>
  );
}

function CodeExample({ title, code }: { title: string; code: string }) {
  const { t } = useLocale();
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  return (
    <div className={styles.codeExample}>
      <div className={styles.codeHeading}>
        <strong>{t(title)}</strong>
        <button
          type="button"
          aria-label={`${t("Copy code")}: ${t(title)}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setStatus("copied");
            } catch {
              setStatus("failed");
            }
          }}
        >
          <Copy size={15} aria-hidden="true" /> {t("Copy code")}
        </button>
      </div>
      <pre tabIndex={0} aria-label={t(title)}>
        <code>{code}</code>
      </pre>
      <p className={styles.copyStatus} role="status">
        {status === "copied"
          ? t("Code copied.")
          : status === "failed"
            ? t("Copy unavailable. Select the code and copy it manually.")
            : ""}
      </p>
    </div>
  );
}

export default function StudioGuide() {
  const { t, language } = useLocale();
  const { dark, changeTheme } = usePublicTheme();
  const [activeChapter, setActiveChapter] =
    useState<keyof typeof chapters>("start");
  const contents = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const first = document.getElementById("start");
      const marker =
        Math.max(
          document.querySelector("header")?.getBoundingClientRect().height ?? 0,
          first ? parseFloat(getComputedStyle(first).scrollMarginTop) || 0 : 0,
        ) + 2;
      let current: keyof typeof chapters = "start";
      for (const id of Object.keys(chapters) as (keyof typeof chapters)[]) {
        const section = document.getElementById(id);
        if (section && section.getBoundingClientRect().top <= marker)
          current = id;
      }
      setActiveChapter(current);
      const navigation = contents.current;
      const link = navigation?.querySelector(`a[href="#${current}"]`);
      if (
        navigation &&
        link &&
        getComputedStyle(navigation).position === "sticky"
      ) {
        const bounds = navigation.getBoundingClientRect();
        const target = link.getBoundingClientRect();
        if (target.top < bounds.top || target.bottom > bounds.bottom)
          navigation.scrollTop += target.top - bounds.top - bounds.height / 2;
      }
    };
    const schedule = () => {
      if (frame === undefined) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, [language]);
  return (
    <FluentProvider
      theme={dark ? publicDarkTheme : publicLightTheme}
      className={`${siteStyles.page} ${dark ? siteStyles.dark : siteStyles.light} ${styles.page}`}
    >
      <PublicHeader page="guide" dark={dark} changeTheme={changeTheme} />
      <main id="main-content" tabIndex={-1} className={styles.main}>
        <div className={styles.hero}>
          <p className={styles.eyebrow}>
            <BookOpen size={16} aria-hidden="true" />{" "}
            {t("DESIGN WITH CONFIDENCE")}
          </p>
          <h1>{t("Menu Studio guide")}</h1>
          <p>
            {t(
              "From your first template to a tested menu. A practical guide for designing, connecting and reviewing your own customer journeys.",
            )}
          </p>
          <div className={styles.notice}>
            <strong>{t("Start safely in Sandbox.")}</strong>{" "}
            {t(
              "Reading this guide requires no account. Designing a menu requires your Developer workspace. Publishing a version does not activate a carrier, take a payment or grant Production access.",
            )}
          </div>
        </div>
        <div className={styles.layout}>
          <nav
            ref={contents}
            className={styles.contents}
            aria-label={t("Guide contents")}
          >
            <h2>{t("On this page")}</h2>
            <ol>
              {Object.entries(chapters).map(([id, title]) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={activeChapter === id ? "location" : undefined}
                  >
                    {t(title)}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <article
            className={styles.content}
            aria-label={t("Menu Studio instructions")}
          >
            <section aria-labelledby="quick-start-title">
              <h2 id="quick-start-title">{t("Your first useful workflow")}</h2>
              <Steps
                ordered
                items={[
                  "Choose a template in your free Sandbox and give your app a name.",
                  "Edit one customer message, apply the change and save a named draft.",
                  "Start the phone simulator and try each route with sample data.",
                  "When the flow works, continue below to connect your API and prepare your launch.",
                ]}
              />
            </section>
            <Chapter id="start">
              <Steps
                ordered
                items={[
                  "Open Studio and sign in with Google using your Developer account. Select Sandbox in the environment selector.",
                  "Choose Create app. Give the app a clear name, then select Experience template as the menu source.",
                  "Choose an English (EN) or French (FR) starter and create the draft app. You receive your own editable copy; changing it never changes the catalogue or another app.",
                  "Choose Open workspace, then Menu Studio. Your template draft opens automatically. Use Saved drafts to load another saved draft.",
                  "Read the messages and follow each branch before editing. Decide what your customer should be able to complete, cancel or exit.",
                ]}
              />
              <p>
                {t(
                  "Available starters: Job alerts, Customer support request, Appointment request, Order status lookup, Offers and subscriptions, and Utility bill payment. Each is available in English and French.",
                )}
              </p>
              <p>
                {t(
                  "The language buttons change the interface and this guide, not the messages you author. Choose the appropriate template language and write customer-facing text in that language.",
                )}
              </p>
              <Screenshot
                src="/images/studio-template-picker.png"
                width={600}
                height={828}
                alt="Studio Create app dialog with Experience template and Job alerts selected."
                caption="Choose your template and language before creating the draft. This example uses Job alerts; choose Offers and subscriptions for the walkthrough in chapter 10."
              />
            </Chapter>
            <Chapter id="canvas">
              <p>
                {t(
                  "The canvas shows steps and their routes. Each step has a type icon before its name. The entry marker identifies where a conversation starts; it is not a sixth node type.",
                )}
              </p>
              <p>
                {t(
                  "Studio opens in Fit view. The entry step does not offer Back (0) or Main menu (00); these shortcuts are available on later steps when enabled.",
                )}
              </p>
              <Steps
                items={[
                  "Use the add-step control to choose a node type. Give every step a meaningful name, such as Welcome, Choose offer or Review request.",
                  "Open Edit step to change its Content, Behaviour or Advanced settings. Step name is your design label; Step message is what the customer reads.",
                  "To change an existing node, use Node type in Edit step, review the warning and choose Change node type. Configure its new fields and routes, then Apply step. Incoming connections and position stay in place; Undo canvas change restores the previous type and settings.",
                  "Choose Apply step to apply an edit to the working draft. Closing the editor without applying does not save that editor text.",
                  "Use Set as entry step on the intended first step. Moving a card changes its position, not the route or entry point.",
                  "Fit view frames the whole flow. Focus selected routes follows the selected step and its connected routes. Manual pan or zoom exits those modes; editing a step keeps your manual framing.",
                  "Use search to find a step in a large menu. Hover or focus the canvas controls to read their tooltips; names remain available when controls use icons.",
                ]}
              />
              <Screenshot
                src="/images/guide-studio-canvas.png"
                width={1134}
                height={758}
                alt="Studio canvas showing the offers and subscriptions draft, typed node icons and connected routes."
                caption="Read the flow from its entry step and follow each branch. The type icon identifies the purpose of each card."
              />
            </Chapter>
            <Chapter id="nodes">
              <div className={styles.nodes}>
                {nodeTypes.map(([Icon, name, description]) => (
                  <div className={styles.node} key={name}>
                    <Icon size={22} aria-hidden="true" />
                    <div>
                      <h3>{t(name)}</h3>
                      <p>{t(description)}</p>
                    </div>
                  </div>
                ))}
              </div>
              <p>
                {t(
                  "Changing type replaces incompatible choices, conditions or API mappings. API action requires a configured capability. To change the shared Goodbye node, first choose another End step for shared Goodbye in Flow settings.",
                )}
              </p>
            </Chapter>
            <Chapter id="routes">
              <Steps
                ordered
                items={[
                  "Edit a Menu step. Enter a short Step message, then expand a choice.",
                  "Set Choice key to the input the customer sends, and Choice label to its meaning. For example: key 1, label Activate.",
                  "Select Next step for that choice. A choice marked Not connected is not a working route. Connect every choice you want customers to use.",
                  "Add the remaining choices and Apply step. Numeric keys are sorted numerically: 1, 2, 10, not 1, 10, 2.",
                  "You can also connect compatible canvas handles. Reopen the step to verify the intended destination, especially when several branches reach the same card.",
                ]}
              />
              <p>
                {t(
                  "Use shared navigation and each step's Behaviour settings for Back, main-menu return and exit behaviour. Check inherited settings before creating extra navigation choices. Test navigation after collecting answers: returning to a menu should not accidentally submit the same action twice.",
                )}
              </p>
              <Screenshot
                src="/images/guide-studio-editor.png"
                width={384}
                height={682}
                alt="Studio step editor with Content, Behaviour and Advanced tabs and currency choice routes."
                caption="Edit the customer message and choices, verify the next step, then Apply step. A closed editor is not the same as a saved draft."
              />
            </Chapter>
            <Chapter id="variables">
              <p>
                {t(
                  "Open Flow settings > Variables. Shared variables hold values for one conversation: currency, the selected offer, a reference or an API result. Define the type and default, apply each value, and save the draft. A default is not shared customer state across conversations.",
                )}
              </p>
              <Steps
                items={[
                  "Use a string for references, phone numbers and values with leading zeroes. Use a numeric or boolean type only when the value really has that meaning.",
                  "In a choice, assign a fixed value or copy another variable. For example, choosing CDF sets currency to CDF; choosing an offer can copy offer_1_name into offer.",
                  "Use {offer} or {currency} in messages and choice labels. The name inside braces must match an existing variable. For older imported flows, use Activate shared variables before relying on interpolation.",
                  "Keep API tokens, passwords and other credentials out of defaults, menu messages and JSON examples. Store restricted test credentials only in the dedicated connection form.",
                ]}
              />
              <CodeExample
                key={t("Example review message:")}
                title="Example review message:"
                code={t(
                  "Offer: {offer}. Period: {period}. Amount: {amount} {currency}. Confirm?",
                )}
              />
              <p>
                {t(
                  "Paste this into Step message, not into the JSON importer. Define offer, period, amount and currency first; keep the variable names inside single braces unchanged.",
                )}
              </p>
            </Chapter>
            <Chapter id="answers">
              <Steps
                ordered
                items={[
                  "Create the answer variable in Flow settings > Variables before wiring the collection step.",
                  "Add Collect an answer. Write one clear question and select Save answer to variable.",
                  "Choose Next step. Review the variable's type and the step's Behaviour settings for validation and retry behaviour.",
                  "Apply step, then try a valid answer, an empty or invalid answer, and Back or exit in the simulator. Use synthetic data, not real customer secrets.",
                ]}
              />
              <p>
                {t(
                  "Collecting text is not the same as verifying it. A typed date does not reserve an appointment; an order reference is not proof of ownership. Connect an authorized API when your service needs verification.",
                )}
              </p>
            </Chapter>
            <Chapter id="decisions">
              <p>
                {t(
                  "Add a Decision, choose a Variable, enter the typed Equals value and select its Next step. Add other conditions as needed, and always set Otherwise to a safe destination. Matching cases are evaluated in order; Otherwise handles unmatched values.",
                )}
              </p>
              <p>
                {t(
                  "For example, route request_kind = deactivate to a deactivation review and use Otherwise for activation. For an order lookup, branch on the mapped API status, not on a success message you wrote yourself.",
                )}
              </p>
            </Chapter>
            <Chapter id="integrations">
              <Steps
                ordered
                items={[
                  "Get the API owner's permission, public HTTPS test endpoint, OpenAPI definition and restricted test credentials. Confirm what the test operation can change.",
                  "Open Applications & Actions > Import OpenAPI. Import a supported operation, review its required inputs and outputs, then select the API on an API action node.",
                  "Configure and save the connection for that endpoint. On the self-service Sandbox path, explicitly confirm that you are authorized to test this API. Private or reserved addresses are not supported by this public HTTPS path.",
                  "Create variables for the inputs and outputs you need. Add or edit an API action and choose its API capability.",
                  "Map every required API input to the appropriate variable. Check required references and values collected earlier in the journey; an unmapped required input blocks testing.",
                  "Map response outputs to your flow variables and set Success, Failure and any output-dependent routes. Include an honest unavailable or not-found destination.",
                  "Configure action confirmation where required. A review Menu is useful, but it does not replace the real-action consent required by Sandbox API testing.",
                  "Apply the edits, Validate experience, Save draft and publish a Sandbox version before testing the full real workflow.",
                ]}
              />
              <p>
                {t(
                  "Importing an operation describes an API contract; it does not prove that the endpoint is reachable or that authentication works. Saving a connection or credentials does not send an API request.",
                )}
              </p>
              <h3>{t("Worked API example: order status")}</h3>
              <p>
                {t(
                  "This minimal, read-only OpenAPI example is importable in Studio. api.example.com is a placeholder, not a working demo server. Replace it with an authorized public HTTPS test endpoint and adapt the contract and authentication to your API before testing.",
                )}
              </p>
              <p>
                <a href="/docs/examples/order-status.openapi.json" download>
                  {t("Download the OpenAPI example (JSON)")}
                </a>
              </p>
              <details>
                <summary>{t("View the importable OpenAPI example")}</summary>
                <CodeExample
                  title="Order-status OpenAPI contract"
                  code={JSON.stringify(orderStatusOpenApi, null, 2)}
                />
              </details>
              <CodeExample
                title="Example HTTP request"
                code={
                  "curl --request GET \\\n  'https://api.example.com/orders/DEMO-1042' \\\n  --header 'Accept: application/json'"
                }
              />
              <CodeExample
                title="Mock response — not a real order result"
                code={'{\n  "status": "shipped"\n}'}
              />
              <h3>{t("Map the request and response")}</h3>
              <p>
                {t(
                  "Create string variables reference and order_status. Collect a synthetic reference such as DEMO-1042, import GET /orders/{reference}, then configure these mappings on the API action:",
                )}
              </p>
              <div
                className={styles.tableScroll}
                role="region"
                aria-label={t("Order-status action mappings")}
                tabIndex={0}
              >
                <table>
                  <caption>{t("Order-status action mappings")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("Direction")}</th>
                      <th scope="col">{t("API field")}</th>
                      <th scope="col">{t("Flow variable")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">{t("Input")}</th>
                      <td>
                        <code>reference</code>
                      </td>
                      <td>
                        <code>reference</code>
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">{t("Output")}</th>
                      <td>
                        <code>status</code>
                      </td>
                      <td>
                        <code>order_status</code>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>
                {t(
                  "After Success, add a Decision on order_status: shipped shows the shipped result; pending shows a pending result; not_found shows an honest not-found message. Route Otherwise and API Failure to a safe unavailable message. Never treat a failed request as an order confirmation.",
                )}
              </p>
            </Chapter>
            <Chapter id="testing">
              <h3>{t("Phone simulator: safe menu testing")}</h3>
              <p>
                {t(
                  "Open Simulator and Start preview. Enter each choice key or collected answer, then continue. Exercise success, failure, invalid input, Back, main menu, cancellation and exit. The ordinary phone simulator uses simulated responses; it does not test your real API authentication or execute a payment.",
                )}
              </p>
              <h3>{t("Real API testing: authorized end-to-end execution")}</h3>
              <Steps
                ordered
                items={[
                  "Open Applications & Actions and find Sandbox API integrations. Save the API's isolated test credentials in its credential form, never in the menu.",
                  "Return to Menu Studio > Real API testing. Choose the saved integration and the published Sandbox version you want to exercise.",
                  "Run preflight and resolve connection, contract or input errors. Walk through the menu and inspect the mapped result at every API action.",
                  "Explicitly confirm each real action. Test against a provider sandbox with bounded test data; a Sandbox request can still change the external system.",
                  "For a multi-action flow, check that the first response supplies the next action's inputs. Also test authentication failure, not-found results and safe cancellation.",
                ]}
              />
              <div className={styles.notice}>
                {t(
                  "No real API credentials? Test the menu with simulated data and keep the result honest. Never show Payment successful, Subscription activated or Appointment booked unless the corresponding authorized API result establishes it.",
                )}
              </div>
              <p>
                {t(
                  "The public HTTPS Sandbox path cannot call localhost or private-network APIs. Those need a separately qualified connection. Publication, a successful API test and carrier or WhatsApp activation are separate approvals.",
                )}
              </p>
              <Screenshot
                src="/images/guide-studio-simulator.png"
                width={352}
                height={714}
                alt="Studio phone simulator showing the offers template currency choices and the numeric keypad."
                caption="Start preview and test each choice key. This is a mock menu preview, not a live carrier session or a real payment."
              />
            </Chapter>
            <Chapter id="example">
              <p>
                {t(
                  "Start with Offers and subscriptions. Keep one list of actual items, not separate Offer, Bundle and Service category screens. The starter already separates activation from deactivation.",
                )}
              </p>
              <ol
                className={styles.path}
                aria-label={t("Example activation journey")}
              >
                {[
                  "Choose currency",
                  "Welcome",
                  "Choose an offer",
                  "Choose a period",
                  "Choose payment",
                  "Review",
                  "End session",
                ].map((item) => (
                  <li key={item}>{t(item)}</li>
                ))}
              </ol>
              <Steps
                ordered
                items={[
                  "In Flow settings > Variables, edit offer_1_name, offer_2_name and offer_3_name to your own offers, bundles or services. The same names appear in the list and review.",
                  "Set your CDF and USD daily, weekly, monthly and annual prices. These shared period prices apply to all three items. For different item prices, duplicate the period step and give each item its own route and price variables.",
                  "Keep the first Menu as currency selection. Welcome offers Activate, Deactivate and the configured exit navigation.",
                  "Activation goes through the item list, billing period, payment method and review. Display the selected offer, period, amount and currency before confirmation.",
                  "Deactivation goes from the item list to its own confirmation, without requesting a billing period or payment.",
                  "Keep the starter's not-connected result until you add and qualify your real subscription or payment API. Selecting Mobile Money is not a payment transaction.",
                  "Apply each change, save a named draft, then simulate both currencies and both activation and deactivation paths, including cancellation.",
                ]}
              />
            </Chapter>
            <Chapter id="publishing">
              <Steps
                ordered
                items={[
                  "Apply step commits editor changes to the working canvas. Apply or cancel pending capability changes in Applications & Actions as well.",
                  "Validate experience checks the flow and its contracts. It does not certify external API reachability, credentials or provider approval.",
                  "Enter a Draft title and choose Save draft for permanent server storage. Save regularly, then reload the saved draft to confirm you selected the intended revision.",
                  "Choose Publish and review the publication confirmation. Publishing requires this workspace's Developer account and publication permission; resolve validation errors first.",
                  "A published version is immutable. Further changes belong in a new draft and require a new publication. Use Versions / Audit to inspect publication history.",
                  "Publishing in Sandbox does not put a service live. Production access, promotion, channel binding, provider and commercial approval remain separate. Contact Servinexa for your launch.",
                ]}
              />
              <p>
                {t(
                  "Applied working changes can recover after session expiry and signing in again in the same browser tab for up to 24 hours, only after the same author, workspace and application are authorized again. Unapplied editor text, credentials and simulator state are not recovered. Explicit sign-out or confirmed discard clears recovery. This is not a replacement for Save draft.",
                )}
              </p>
            </Chapter>
            <Chapter id="checklist">
              <Steps
                items={[
                  "Every intended choice reaches the right next step; every branch can finish, cancel or exit without a dead end.",
                  "Messages are short, clear and in the customer's language. Choice keys are unique and review screens show the actual selected values.",
                  "Required variables have the right types, defaults and API mappings. Currency, amount, item and period remain consistent when navigating back.",
                  "Valid, invalid, not-found, API failure and declined-confirmation paths have all been tested. Multi-action workflows use actual preceding outputs.",
                  "No credentials or real customer secrets appear in prompts, defaults, screenshots or shared examples.",
                  "The named draft and intended immutable version are saved. The handover distinguishes simulated results, authorized Sandbox API results and approved Production availability.",
                ]}
              />
            </Chapter>
            <Chapter id="troubleshooting">
              {[
                [
                  "My changes disappeared.",
                  "Check whether you used Apply step and Save draft, and whether Saved drafts points to the right revision. Recovery does not include unapplied editor text or replace a permanent save.",
                ],
                [
                  "Save or Publish is disabled.",
                  "Resolve validation issues, apply or cancel pending Flow settings edits, enter a draft title for saving and check your account permissions. A conflicting revision should be reloaded and reviewed, not overwritten blindly.",
                ],
                [
                  "A choice cannot be selected.",
                  "Check its Next step and any condition. Not connected choices are not working routes; a condition may hide a choice until its variables have the expected values.",
                ],
                [
                  "An API action has no usable result.",
                  "Check the selected capability, all required input mappings, output mappings and failure route. Then use Real API testing to check the saved connection and restricted credentials; the phone simulator is not a real authentication test.",
                ],
                [
                  "My API is rejected before execution.",
                  "Use an authorized public HTTPS test endpoint. Localhost, private or reserved addresses and unsupported contracts are not admitted by this public path. Resolve preflight errors rather than weakening network or credential checks.",
                ],
                [
                  "An action outcome is unknown.",
                  "Do not repeat a payment or another write just to get a clearer message. Keep the test reference, check the provider result and reconcile the outcome before trying another action.",
                ],
                [
                  "The Overview says USSD is not configured.",
                  "The installation has no configured USSD usage service. This does not prevent menu design or phone simulation, and it must not be interpreted as measured zero traffic or an activated carrier.",
                ],
                [
                  "I published, but the service is not live.",
                  "Publication saves an immutable version; it is not Production or channel activation. Check the selected environment and ask Servinexa to qualify the intended service, provider and launch approvals.",
                ],
              ].map(([title, answer]) => (
                <details key={title}>
                  <summary>{t(title!)}</summary>
                  <p>{t(answer!)}</p>
                </details>
              ))}
            </Chapter>
            <div className={styles.finish}>
              <h2>{t("Build one useful journey first.")}</h2>
              <p>
                {t(
                  "Start with a template, make one change, save it and test every route. Add real integrations only when the menu works and you are authorized to exercise the API.",
                )}
              </p>
              <a className={styles.primary} href="/studio">
                {t("Open Menu Studio")}{" "}
                <ArrowRight size={16} aria-hidden="true" />
              </a>
            </div>
          </article>
        </div>
      </main>
      <PublicFooter />
    </FluentProvider>
  );
}
