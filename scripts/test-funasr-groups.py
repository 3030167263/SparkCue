"""Validate real grouping source without torch downloads. Not audio-quality evidence."""
import ast
import math
import time
import uuid
import unittest
from pathlib import Path

SOURCE = Path(__file__).with_name("funasr-server.py")
tree = ast.parse(SOURCE.read_text(encoding="utf-8"))
nodes = [node for node in tree.body if isinstance(node, (ast.ClassDef, ast.FunctionDef)) and node.name in {"SpeakerClusters", "acquire_group_room", "release_group_room"}]
namespace = {"math": math, "time": time, "uuid": uuid, "group_rooms": {}}
exec(compile(ast.Module(body=nodes, type_ignores=[]), str(SOURCE), "exec"), namespace)

class SpeakerGroupsTest(unittest.TestCase):
    def test_two_four_six_voices_and_similar_repeated_windows(self):
        for count in [2, 4, 6]:
            clusters = namespace["SpeakerClusters"]()
            vectors = [[1.0 if i == j else 0.0 for i in range(8)] for j in range(count)]
            ids = [clusters.identify(vector)[0] for vector in vectors]
            self.assertEqual(len(set(ids)), count)
            self.assertEqual([clusters.identify(vector)[0] for vector in vectors], ids)

    def test_ambiguous_overlap_not_forced_into_a_person(self):
        clusters = namespace["SpeakerClusters"]()
        clusters.identify([1, 0, 0]); clusters.identify([0, 1, 0])
        self.assertIsNone(clusters.identify([1, 1, 0])[0])
        self.assertEqual(len(clusters.centers), 2)

    def test_dimensions_and_invalid_vectors_do_not_corrupt_centers(self):
        clusters = namespace["SpeakerClusters"]()
        clusters.identify([1, 0])
        with self.assertRaises(ValueError): clusters.identify([1, 0, 0])
        with self.assertRaises(ValueError): clusters.identify([0, 0])
        self.assertEqual(len(clusters.centers), 1)

    def test_rooms_are_shared_within_session_and_cleared_after_last_connection(self):
        namespace["acquire_group_room"]("room")
        first = namespace["group_rooms"]["room"]
        namespace["acquire_group_room"]("room")
        self.assertEqual(first["references"], 2)
        namespace["release_group_room"]("room")
        self.assertIn("room", namespace["group_rooms"])
        namespace["release_group_room"]("room")
        self.assertNotIn("room", namespace["group_rooms"])
        self.assertEqual(first["clusters"].centers, [])
        namespace["acquire_group_room"]("room")
        self.assertNotEqual(namespace["group_rooms"]["room"]["generation"], first["generation"])
        namespace["release_group_room"]("room")

if __name__ == "__main__": unittest.main()
