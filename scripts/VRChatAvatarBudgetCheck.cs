// MIT License - Drop into Assets/Editor/ inside a Unity 2022.3 LTS VRChat Creator Companion project.
// Checks skinned triangle count, mesh count, and material count against VRChat PC and Meta Quest limits.
using UnityEditor;
using UnityEngine;

public static class VRChatAvatarBudgetCheck
{
    [MenuItem("Tools/Almighty/Check VRChat PC & Quest Budget")]
    public static void CheckSelection()
    {
        var root = Selection.activeGameObject;
        if (!root)
        {
            Debug.LogWarning("Select your avatar root GameObject in the Hierarchy first.");
            return;
        }

        int tris = 0, mats = 0, meshes = 0;
        foreach (var smr in root.GetComponentsInChildren<SkinnedMeshRenderer>(true))
        {
            if (smr.sharedMesh == null) continue;
            meshes++;
            tris += smr.sharedMesh.triangles.Length / 3;
            mats += smr.sharedMaterials.Length;
        }

        string questRank = tris <= 7500 && meshes <= 1 && mats <= 1
            ? "Excellent (Quest)"
            : tris <= 10000 && meshes <= 2 && mats <= 2
                ? "Good (Quest)"
                : tris <= 15000 ? "Medium (Quest)" : "Poor/Very Poor (decimate under 10,000 tris)";

        string pcRank = tris <= 32000 ? "Excellent (PC)" : tris <= 70000 ? "Good (PC)" : "Medium/Poor (PC)";
        Debug.Log($"[VRChat Budget] {root.name}: {tris:N0} tris | {meshes} skinned mesh(es) | {mats} material(s) -> PC: {pcRank} | Quest: {questRank}");
    }
}
