import unittest

import numpy as np
import torch

from atlas_task_policy_gru_v1 import AtlasDeepEventGRUChallenger, temporal_observations_to_tensor


class DeepEventChallengerTests(unittest.TestCase):
    def test_fp64_gru_matches_independent_gate_equations(self):
        torch.manual_seed(19)
        model = AtlasDeepEventGRUChallenger(('a', 'b', 'c', 'd'), 4).double().eval()
        x = torch.randn(1, 3, 64, dtype=torch.float64)
        with torch.no_grad():
            channels = x.transpose(1, 2)
            local = torch.cat([torch.relu(conv(torch.nn.functional.pad(channels, (k - 1, 0))))
                               for conv, k in zip(model.convs, (3, 5))], dim=1).transpose(1, 2).numpy()[0]
            weights = {k: v.detach().numpy() for k, v in model.gru.named_parameters()}
            sigmoid = lambda a: 1 / (1 + np.exp(-a))
            for layer in range(2):
                hidden = np.zeros(4, dtype=np.float64)
                states = []
                for step in local:
                    gi = weights[f'weight_ih_l{layer}'] @ step + weights[f'bias_ih_l{layer}']
                    gh = weights[f'weight_hh_l{layer}'] @ hidden + weights[f'bias_hh_l{layer}']
                    ir, iz, inn = np.split(gi, 3)
                    hr, hz, hn = np.split(gh, 3)
                    reset, update = sigmoid(ir + hr), sigmoid(iz + hz)
                    candidate = np.tanh(inn + reset * hn)
                    hidden = (1 - update) * candidate + update * hidden
                    states.append(hidden.copy())
                local = np.asarray(states)
            actual = model(x, torch.tensor([3]))
            for name, head in model.heads.items():
                expected = head.weight.numpy() @ local[-1] + head.bias.numpy()
                np.testing.assert_allclose(actual[name].numpy(), expected, atol=1e-12, rtol=1e-12)
        model.zero_grad()
        loss = model(x, torch.tensor([3]))['a'].sum()
        loss.backward()
        parameter = model.gru.weight_hh_l1
        analytic = parameter.grad[0, 0].item()
        epsilon = 1e-5
        with torch.no_grad():
            original = parameter[0, 0].item()
            parameter[0, 0] = original + epsilon
            plus = model(x, torch.tensor([3]))['a'].item()
            parameter[0, 0] = original - epsilon
            minus = model(x, torch.tensor([3]))['a'].item()
            parameter[0, 0] = original
        self.assertAlmostEqual(analytic, (plus - minus) / (2 * epsilon), places=9)

    def test_feature_decoder_preserves_missing_zero_and_rejects_mask_drift(self):
        names = tuple(f'f{i}' for i in range(32))
        row = {'ledgerSequence': 2, 'features': dict.fromkeys(names, 0), 'presence': [1] * 32}
        row['features'][names[0]] = None
        row['presence'][0] = 0
        snapshot = {'schema': 'atlas.temporal-event-features.v1', 'featureRevision': 'test',
                    'featureNames': names, 'observations': [row]}
        tensor = temporal_observations_to_tensor(snapshot, feature_names=names, feature_revision='test')
        self.assertEqual(tuple(tensor.shape), (1, 64))
        self.assertEqual(tensor[0, 32].item(), 0)
        self.assertEqual(tensor[0, 33].item(), 1)
        row['presence'][0] = 1
        with self.assertRaisesRegex(ValueError, 'PRESENCE'):
            temporal_observations_to_tensor(snapshot, feature_names=names, feature_revision='test')

    def test_causal_prefix_padding_and_gradients(self):
        torch.manual_seed(7)
        model = AtlasDeepEventGRUChallenger(('a', 'b', 'c', 'd'), 8).eval()
        x = torch.randn(2, 6, 64, requires_grad=True)
        lengths = torch.tensor([3, 6])
        outputs = model(x, lengths)
        prefix = model(x[:1, :3], torch.tensor([3]))
        for name in outputs:
            torch.testing.assert_close(outputs[name][:1], prefix[name], atol=1e-6, rtol=1e-5)
        sum(v.sum() for v in outputs.values()).backward()
        self.assertTrue(torch.isfinite(x.grad).all())
        self.assertEqual(torch.count_nonzero(x.grad[0, 3:]).item(), 0)

    def test_rejects_invalid_inputs(self):
        with self.assertRaises(ValueError):
            AtlasDeepEventGRUChallenger(('a', 'a', 'b', 'c'))
        model = AtlasDeepEventGRUChallenger(('a', 'b', 'c', 'd'))
        for x, lengths in [(torch.zeros(1, 2, 32), torch.tensor([2])),
                           (torch.zeros(1, 2, 64), torch.tensor([3])),
                           (torch.full((1, 2, 64), float('nan')), torch.tensor([2]))]:
            with self.assertRaises(ValueError):
                model(x, lengths)


if __name__ == '__main__':
    unittest.main()
