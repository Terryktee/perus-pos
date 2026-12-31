import logging
from unittest.mock import patch

from django.test import Client, TestCase

from perus.core.middleware import AddRequestId


class ErrorTests(TestCase):
    def test_a_crash_answers_in_json_with_the_number_in_the_log(self):
        with patch("config.urls.connection.cursor", side_effect=RuntimeError("secret cause")):
            with self.assertLogs("django.request", "ERROR") as logs:
                r = Client(raise_request_exception=False).get("/health")
        self.assertEqual(r.status_code, 500)
        error = r.json()["error"]
        self.assertEqual((error["code"], error["request_id"]), ("server_error", r["X-Request-ID"]))
        self.assertNotIn(b"secret cause", r.content)
        record = logs.records[0]
        self.assertTrue(AddRequestId().filter(record))
        self.assertEqual(record.request_id, error["request_id"])
        self.assertIn("secret cause", logs.output[0])

    def test_other_log_lines_need_no_request(self):
        record = logging.makeLogRecord({"msg": "hello"})
        AddRequestId().filter(record)
        self.assertEqual(record.request_id, "-")
