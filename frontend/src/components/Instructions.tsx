/**
 * Help text shown under the form and sent to the brain as PAGE TEXT, so the
 * "answer" intent has real facts to draw on. Everything here is taken from
 * pgportal.gov.in (home, FAQ, About, Contact pages) as read on 30 Nov 2026.
 * Do not add facts that are not on the portal.
 */
export function Instructions() {
  return (
    <section
      aria-labelledby="instructions-heading"
      className="mt-6 border border-slate-400 bg-white text-sm text-slate-800"
      data-talkfill-page-text
    >
      <h2
        id="instructions-heading"
        className="border-b border-slate-400 bg-slate-200 px-4 py-2 text-base font-bold text-slate-900"
      >
        Instructions &amp; information
      </h2>
      <div className="space-y-3 px-4 py-3">
        <p>
          CPGRAMS (Centralised Public Grievance Redress and Monitoring System) is an online platform
          available to citizens 24x7 to lodge grievances to public authorities on any subject related
          to service delivery. It is a single portal connected to all Ministries/Departments of the
          Government of India and States. It is run by the Department of Administrative Reforms &amp;
          Public Grievances (DARPG), Ministry of Personnel, Public Grievances &amp; Pensions.
        </p>
        <p>
          Registration form fields: Name, Gender (Male / Female / Transgender), Address, Country,
          State, District, Pincode, Mobile Number, Phone Number, E-mail Address and Security Code.
          Fields marked with * are mandatory. The Security Code must be typed by you.
        </p>
        <div>
          <p className="font-semibold">Fees</p>
          <p>The Government does not charge any fee for filing grievances.</p>
        </div>
        <div>
          <p className="font-semibold">Tracking and timelines</p>
          <ul className="list-disc pl-5">
            <li>A unique registration number is given to each grievance; use it to track status.</li>
            <li>
              Grievances should be disposed of within 21 days. In case of delay an interim reply with
              reasons is to be given.
            </li>
            <li>
              After closure you can give feedback. If the rating is "Poor", the option to file an appeal
              is enabled. An appeal must be filed within 30 days.
            </li>
            <li>A closed grievance cannot be reopened; lodge a fresh grievance instead.</li>
          </ul>
        </div>
        <div>
          <p className="font-semibold">Issues not taken up for redress</p>
          <ul className="list-disc pl-5">
            <li>RTI matters</li>
            <li>Court related / sub-judice matters, or any matter concerning a court judgment</li>
            <li>Religious matters</li>
            <li>Personal and family disputes</li>
            <li>
              Anything that impacts the territorial integrity of the country or friendly relations
              with other countries
            </li>
            <li>
              Service matters of Government employees, including disciplinary proceedings, unless the
              employee has already exhausted the prescribed channels
            </li>
          </ul>
        </div>
        <div>
          <p className="font-semibold">Other ways and help</p>
          <ul className="list-disc pl-5">
            <li>Grievances sent by e-mail are not attended to; lodge them on the portal.</li>
            <li>Grievances can also be sent by post (no prescribed format) or filed through a Common Service Centre.</li>
            <li>Technical support: cpgrams-darpg[at]nic[dot]in</li>
          </ul>
        </div>
        <p className="text-xs text-slate-500">
          Source: pgportal.gov.in (home, FAQ, About and Contact pages), read 30 Nov 2026. This is a
          prototype replica.
        </p>
      </div>
    </section>
  );
}
