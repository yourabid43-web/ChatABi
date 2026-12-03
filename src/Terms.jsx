import './PrivacyPolicy.css'

function Terms({ onBack }) {
  return (
    <div className="privacy-page">
      <button onClick={onBack} className="privacy-back">
        ← Back to ChatABi
      </button>

      <h1>Terms of Service</h1>
      <p>Last updated: December 3, 2026</p>

      <h2>1. Acceptance of Terms</h2>
      <p>
        By accessing or using ChatABi, you agree to these Terms
        of Service. If you do not agree, please do not use the service.
      </p>

      <h2>2. Your Account</h2>
      <p>
        You are responsible for maintaining the security of your
        account and for activity carried out through it.
      </p>

      <h2>3. Acceptable Use</h2>
      <p>
        You agree not to use ChatABi for unlawful activities,
        fraud, harassment, abuse, or activities that could harm
        other people or the service.
      </p>

      <h2>4. AI-Generated Responses</h2>
      <p>
        ChatABi uses artificial intelligence to generate responses.
        Responses may be inaccurate, incomplete, or outdated.
        Always verify important information independently.
      </p>

      <h2>5. User Content and Chat History</h2>
      <p>
        You are responsible for the messages and files you submit.
        Chat history may be stored in your browser and Firebase.
        Avoid sharing passwords, financial details, or other
        sensitive information.
      </p>

      <h2>6. Third-Party Services</h2>
      <p>
        ChatABi uses services such as Firebase and Google Gemini.
        Their availability and use are also subject to their
        respective terms and policies.
      </p>

      <h2>7. Service Availability</h2>
      <p>
        We aim to keep ChatABi available, but uninterrupted
        access is not guaranteed. Features may change or become
        temporarily unavailable.
      </p>

      <h2>8. Changes to These Terms</h2>
      <p>
        We may update these Terms when necessary. Updated terms
        will be published on this website.
      </p>

      <h2>9. Contact</h2>
      <p>
        For questions about these Terms, contact us at
        yourabid43@gmail.com.
      </p>
    </div>
  )
}

export default Terms
