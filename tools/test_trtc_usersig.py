import base64, hashlib, hmac, unittest, zlib, json
import trtc_usersig as t


class UserSigTest(unittest.TestCase):
    def test_roundtrip_and_signature(self):
        sig = t.gen_user_sig(1400000001, "secret", "host_1", expire=3600, now=1_700_000_000)
        claims = t.decode_user_sig(sig)
        self.assertEqual(claims["TLS.identifier"], "host_1")
        self.assertEqual(claims["TLS.sdkappid"], 1400000001)
        self.assertEqual(claims["TLS.expire"], 3600)
        content = "TLS.identifier:host_1\nTLS.sdkappid:1400000001\nTLS.time:1700000000\nTLS.expire:3600\n"
        expected = base64.b64encode(hmac.new(b"secret", content.encode(), hashlib.sha256).digest()).decode()
        self.assertEqual(claims["TLS.sig"], expected)
        for ch in "+/=":
            self.assertNotIn(ch, sig)

    def test_user_id_rules(self):
        for bad in ("", "a b", "x" * 33, "é"):
            with self.assertRaises(ValueError):
                t.gen_user_sig(1, "s", bad)


if __name__ == "__main__":
    unittest.main()
