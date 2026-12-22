// Flowplan's helper for Touch ID: seals a 32-byte secret so that only this
// Mac's Secure Enclave opens it again, and only after Touch ID. The app
// (touch-id.js) starts it with one command, writes one JSON object to stdin
// (a secret never stands in the arguments, which other programs can list)
// and reads one JSON object from stdout:
//
//   status              {"available":true} | {"available":false}   no prompt
//   seal  {"secret"}    {"key","sealed"}                            no prompt
//   open  {"key","sealed","reason"}
//                       {"secret"} after the system's Touch ID prompt
//
// Failures: {"error":"cancelled" | "unavailable" | "missing" | "failed"}.
// "missing": the sealed secret can't be opened any more, because the enrolled
// fingers changed (biometryCurrentSet) or it was made on another Mac.
//
// How: a P-256 key made in the Secure Enclave with .biometryCurrentSet (no
// fallback to the Mac's password). `key` is the enclave's own encrypted form
// of it, useless anywhere else. The secret is encrypted with AES-GCM under a
// key derived (HKDF-SHA256) from the agreement of a one-time key with it; the
// enclave only takes part in that agreement after Touch ID. Needs no keychain
// and no entitlement. Nothing here touches the network or writes a file.
import CryptoKit
import Foundation
import LocalAuthentication
import Security

enum Out {
  static func finish(_ object: [String: Any], _ code: Int32 = 0) -> Never {
    if var data = try? JSONSerialization.data(withJSONObject: object, options: []) {
      data.append(0x0A)
      FileHandle.standardOutput.write(data)
    }
    exit(code)
  }
  static func fail(_ code: String) -> Never {
    finish(["error": code], 1)
  }
}

let info = Data("flowplan:touch-id:v1".utf8)

func input() -> [String: Any] {
  let data = FileHandle.standardInput.readDataToEndOfFile()
  guard data.count <= 16_384, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { Out.fail("failed") }
  return object
}
func bytes(_ object: [String: Any], _ name: String) -> Data {
  guard let text = object[name] as? String, let data = Data(base64Encoded: text), !data.isEmpty else { Out.fail("failed") }
  return data
}

func available() -> Bool {
  return SecureEnclave.isAvailable && LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
}
func accessControl() -> SecAccessControl {
  guard
    let control = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil)
  else { Out.fail("failed") }
  return control
}
// The key both sides derive; the one-time public key is its salt.
func symmetricKey(_ shared: SharedSecret, _ oneTime: Data) -> SymmetricKey {
  return shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: oneTime, sharedInfo: info, outputByteCount: 32)
}

func seal() -> Never {
  let secret = bytes(input(), "secret")
  guard secret.count == 32 else { Out.fail("failed") }
  guard available() else { Out.fail("unavailable") }
  do {
    let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: accessControl())
    let oneTime = P256.KeyAgreement.PrivateKey()
    let publicKey = oneTime.publicKey.x963Representation
    let shared = try oneTime.sharedSecretFromKeyAgreement(with: key.publicKey)
    guard let box = try AES.GCM.seal(secret, using: symmetricKey(shared, publicKey)).combined else { Out.fail("failed") }
    // 65 bytes of the one-time public key, then nonce, ciphertext and tag.
    Out.finish(["key": key.dataRepresentation.base64EncodedString(), "sealed": (publicKey + box).base64EncodedString()])
  } catch {
    Out.fail("failed")
  }
}

func open() -> Never {
  let request = input()
  let keyData = bytes(request, "key")
  let sealed = bytes(request, "sealed")
  guard sealed.count > 65, let reason = request["reason"] as? String, !reason.isEmpty else { Out.fail("failed") }
  guard available() else { Out.fail("unavailable") }
  let context = LAContext()
  context.localizedFallbackTitle = ""
  // The prompt first, by itself: afterwards a failure can only be the key's.
  let done = DispatchSemaphore(value: 0)
  var failure: Error?
  context.evaluateAccessControl(accessControl(), operation: .useKeyKeyExchange, localizedReason: reason) { ok, error in
    if !ok { failure = error ?? LAError(.authenticationFailed) }
    done.signal()
  }
  done.wait()
  if let failure = failure {
    switch (failure as? LAError)?.code {
    case .userCancel, .appCancel, .systemCancel, .userFallback, .authenticationFailed: Out.fail("cancelled")
    case .biometryNotAvailable, .biometryNotEnrolled, .biometryLockout, .passcodeNotSet, .notInteractive: Out.fail("unavailable")
    default: Out.fail("failed")
    }
  }
  do {
    let publicData = Data(sealed.prefix(65))
    let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: keyData, authenticationContext: context)
    let oneTime = try P256.KeyAgreement.PublicKey(x963Representation: publicData)
    let shared = try key.sharedSecretFromKeyAgreement(with: oneTime)
    let secret = try AES.GCM.open(AES.GCM.SealedBox(combined: Data(sealed.dropFirst(65))), using: symmetricKey(shared, publicData))
    Out.finish(["secret": secret.base64EncodedString()])
  } catch {
    Out.fail("missing")
  }
}

@main
enum TouchID {
  static func main() {
    switch CommandLine.arguments.dropFirst().first ?? "" {
    case "status": Out.finish(["available": available()])
    case "seal": seal()
    case "open": open()
    default: Out.fail("usage")
    }
  }
}
