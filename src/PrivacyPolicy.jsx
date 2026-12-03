import './PrivacyPolicy.css'

function PrivacyPolicy({ onBack }) {
  return (
    <div className="privacy-page">
      <button onClick={onBack} className="privacy-back">
        ← Back to ChatABi
      </button>

      <h1>Privacy Policy</h1>
      <p>Last updated: December 3, 2026</p>

      <h2>1. Introduction</h2>
      <p>
        Welcome to ChatABi. We respect your privacy and aim to protect
        the information you share while using our service.
      </p>

      <h2>2. Information We Collect</h2>
      <p>
        ChatABi may process your Google account information, chat
        messages, uploaded files, and information needed to operate
        and secure the service.
      </p>

      <h2>3. How We Use Information</h2>
      <p>
        We use information to provide AI responses, save chat history,
        maintain the service, and improve security.
      </p>

      <h2>4. Third-Party Services</h2>
      <p>
        ChatABi uses Firebase for authentication and chat storage,
        and Google Gemini to generate AI responses. Information
        required by these services may be processed by them under
        their respective privacy policies.
      </p>

      <h2>5. Chat History</h2>
      <p>
        Chat history may be stored in your browser's local storage
        and in Firebase. Deleting a chat removes it from the visible
        chat list and attempts to delete its cloud copy.
      </p>

      <h2>6. Data Security</h2>
      <p>
        We use authentication and access controls to help protect
        stored information. However, no online service can guarantee
        absolute security.
      </p>

      <h2>7. Children's Privacy</h2>
      <p>
        ChatABi is not intended to knowingly collect personal
        information from children under 13.
      </p>

      <h2>8. Changes to This Policy</h2>
      <p>
        We may update this policy when our service or practices change.
      </p>

      <h2>9. Contact</h2>
      <p>
        For privacy questions, contact the ChatABi team through
        the official contact channel published on our website.
      </p>
    </div>
  )
}

export default PrivacyPolicy
