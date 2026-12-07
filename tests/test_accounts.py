import os
import uuid
import unittest
from unittest.mock import patch
import app as service


@unittest.skipUnless(os.getenv("DSA_TEST_MONGODB_URI"), "Set DSA_TEST_MONGODB_URI to test against MongoDB")
class Accounts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = patch.dict(os.environ, MONGODB_URI=os.environ["DSA_TEST_MONGODB_URI"],
                             MONGODB_DB="dsa_test_"+uuid.uuid4().hex, GOOGLE_CLIENT_ID="test-client")
        cls.env.start()
        service.database.cache_clear()

    @classmethod
    def tearDownClass(cls):
        db = service.database()
        db.client.drop_database(db.name)
        db.client.close()
        service.database.cache_clear()
        cls.env.stop()

    def setUp(self):
        self.browser = service.app.test_client()
        self.subject = uuid.uuid4().hex
        self.owner = None
        self.question = next(iter(service.IDS.values()))

    def post(self, action, client=None, **data):
        return (client or self.browser).post("/api/index", json={"action":action, "account":self.owner, **data},
                                              headers={"X-DSA-Request":"1"})

    def google(self, client, subject):
        nonce = client.get("/api/index").json["nonce"]
        claims = {"sub":subject, "email":"tester@example.com", "email_verified":True, "nonce":nonce}
        with patch.object(service.id_token, "verify_oauth2_token", return_value=claims):
            result = self.post("google", client=client, credential="test")
        self.assertEqual(result.status_code, 200, result.json)
        return result

    def sign_in(self):
        self.owner = self.google(self.browser, self.subject).json["user"]["id"]

    def test_google_accounts_persist_and_isolate(self):
        self.sign_in()
        for field, value in [("done",True), ("saved",True), ("revision","revisit"), ("notes","Try a small array")]:
            ident = "Arrays" if field == "notes" else self.question
            self.assertEqual(self.post("change", field=field, id=ident, value=value).status_code, 200)
        other = service.app.test_client()
        r = self.google(other, uuid.uuid4().hex)
        self.assertEqual(r.json["progress"], service.empty_progress())
        self.assertEqual(self.post("change", client=other, field="done", id=self.question, value=False).status_code,401)
        self.assertEqual(self.post("logout").status_code,200)
        self.assertIsNone(self.browser.get("/api/index").json["user"])
        other_device = service.app.test_client()
        r = self.google(other_device, self.subject)
        progress = r.json["progress"]
        self.assertIn(self.question, progress.pop("completedAt"))
        self.assertEqual(progress, {"done":[self.question],"saved":[self.question],
                         "revision":{self.question:"revisit"},"notes":{"Arrays":"Try a small array"}})

    def test_import_is_private_additive_and_repeatable(self):
        self.sign_in()
        self.post("change",field="notes",id="Arrays",value="Keep mine")
        backup={"done":[self.question,"retired"],"saved":[self.question],
                "revision":{self.question:"visited"},"notes":{"Arrays":"Older", "Tries":"Prefix"}}
        first=self.post("import",backup=backup)
        self.assertEqual(first.status_code,200)
        self.assertEqual(first.json["skipped"],1)
        self.assertEqual(first.json,self.post("import",backup=backup).json)
        self.assertEqual(first.json["progress"]["notes"],{"Arrays":"Keep mine","Tries":"Prefix"})
        self.assertEqual(first.json["progress"]["done"],[self.question])
        self.assertEqual(self.post("import",backup={"done":[self.question],"saved":"invalid"}).status_code,400)

    def test_password_account_round_trip(self):
        credentials = {"loginId": uuid.uuid4().hex, "password": "long enough for testing"}
        created = self.post("register", name="Desk User", **credentials)
        self.assertEqual(created.status_code, 200, created.json)
        self.owner = created.json["user"]["id"]
        self.assertEqual(self.browser.get("/api/index").json["user"]["name"], "Desk User")
        self.assertEqual(self.post("change", field="done", id=self.question, value=True).status_code, 200)
        self.assertEqual(self.post("logout").status_code, 200)
        self.assertEqual(self.post("register", name="Another User", **credentials).status_code, 409)
        self.assertEqual(self.post("login", **{**credentials, "password":"wrong password"}).status_code, 401)
        restored = self.post("login", **credentials)
        self.assertEqual(restored.json["user"]["id"], self.owner)
        self.assertIn(self.question, restored.json["progress"]["done"])

    def test_edit_display_name(self):
        self.sign_in()
        self.assertEqual(self.post("rename", name="  ").status_code, 400)
        self.assertEqual(self.post("rename", account="different", name="New").status_code, 401)
        self.assertEqual(self.post("rename", name="  New Name  ").status_code, 200)
        user = self.browser.get("/api/index").json["user"]
        self.assertEqual(user["name"], "New Name")
        self.assertEqual(user["id"], self.owner)

    def test_removed_sign_in_methods(self):
        self.sign_in()
        for action in ("addPassword", "linkGoogle"):
            self.assertEqual(self.post(action).status_code, 400)

    def test_google_nonce_and_request_origin(self):
        self.browser.get("/api/index")
        with patch.object(service.id_token,"verify_oauth2_token",return_value={"sub":"subject","nonce":"wrong","email_verified":True}):
            self.assertEqual(self.post("google",credential="test").status_code,401)
        self.assertEqual(self.browser.post("/api/index",json={"action":"login"}).status_code,403)
        r=self.browser.post("/api/index",json={"action":"login"},headers={"X-DSA-Request":"1","Origin":"https://elsewhere.example"})
        self.assertEqual(r.status_code,403)
